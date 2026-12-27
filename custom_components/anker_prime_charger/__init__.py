"""The Anker Prime Charger integration."""

from __future__ import annotations

from typing import Final

from aiohttp import ClientError

from homeassistant.const import CONF_EMAIL, Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed, ConfigEntryNotReady
from homeassistant.helpers import (
    config_validation as cv,
    device_registry as dr,
    entity_registry as er,
)
from homeassistant.helpers.typing import ConfigType

from . import issues
from .const import CONF_DEVICE_SN, CONF_SERVER, DOMAIN
from .coordinator import PrimeChargerConfigEntry, PrimeChargerCoordinator
from .entity import charger_device_info
from .frontend import async_load_cards, async_remove_frontend, async_setup_frontend
from .helpers import translated
from .library import async_create_api, remove_login_cache
from .ports import PORTS
from .schedules import SCHEDULE_PARTS
from .services import async_setup_services
from .solixapi import errors

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

PLATFORMS: Final = [
    Platform.BINARY_SENSOR,
    Platform.BUTTON,
    Platform.EVENT,
    Platform.NUMBER,
    Platform.SELECT,
    Platform.SENSOR,
    Platform.SWITCH,
    Platform.TEXT,
    Platform.TIME,
    Platform.UPDATE,
]

# Entities that earlier versions created and that no longer exist:
# (platform, unique id suffix). Removed from the entity registry at setup.
RETIRED_ENTITIES: Final = (
    # flags of the cloud settings that turned out to do nothing
    (Platform.SWITCH, "_antiloss_mode_status"),
    (Platform.SWITCH, "_temperature_mode_status"),
    # a port schedule's days: now an attribute of its switch (set_days action)
    *(
        (platform, f"_{port.key}_{part}_weekdays{suffix}")
        for platform, suffix in ((Platform.TEXT, ""), (Platform.SELECT, "_preset"))
        for port in PORTS
        for part in SCHEDULE_PARTS
    ),
)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the actions and the dashboard cards."""
    async_setup_services(hass)
    await async_setup_frontend(hass)
    return True


async def async_setup_entry(
    hass: HomeAssistant, entry: PrimeChargerConfigEntry
) -> bool:
    """Set up the charger from a config entry."""
    api = await async_create_api(hass, entry.data, entry.data.get(CONF_SERVER))
    try:
        # A login reused from the library's cache returns False even though the
        # token is valid, so don't check the result. Bad or expired credentials
        # surface as errors on the request below (the library re-logs in on 401).
        await api.async_authenticate()
        # Lists every device the account owns, including standalone chargers
        await api.get_bind_devices()
    except (errors.AuthorizationError, errors.InvalidCredentialsError) as err:
        raise translated(ConfigEntryAuthFailed, "auth_failed", error=err) from err
    except (ClientError, errors.AnkerSolixError) as err:
        raise translated(ConfigEntryNotReady, "cloud_unreachable", error=err) from err

    device_sn = entry.data[CONF_DEVICE_SN]
    if device_sn not in api.devices:
        issues.async_raise(hass, entry, issues.CHARGER_NOT_FOUND, serial=device_sn)
        raise translated(ConfigEntryNotReady, "charger_not_found", serial=device_sn)
    issues.async_clear(hass, entry, issues.CHARGER_NOT_FOUND)

    _remove_retired_entities(hass, entry)
    coordinator = PrimeChargerCoordinator(hass, entry, api, device_sn)
    try:
        await coordinator.async_config_entry_first_refresh()
        entry.runtime_data = coordinator
        # The port devices are child devices of the charger's: register it first
        charger_device = dr.async_get(hass).async_get_or_create(
            config_entry_id=entry.entry_id, **charger_device_info(coordinator)
        )
        coordinator.charger_device_id = charger_device.id

        await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    except BaseException:
        # Each retry has its own MQTT session: this one's would stay connected
        await coordinator.async_stop()
        raise
    # They were removed with the last charger, if this one is added after it
    await async_load_cards(hass)
    return True


async def async_unload_entry(
    hass: HomeAssistant, entry: PrimeChargerConfigEntry
) -> bool:
    """Unload a config entry and close the MQTT connection."""
    if unloaded := await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        await entry.runtime_data.async_stop()
        # raised again by the next setup if the charger still isn't answering
        issues.async_clear(hass, entry, issues.CHARGER_OFFLINE)
    return unloaded


async def async_remove_entry(
    hass: HomeAssistant, entry: PrimeChargerConfigEntry
) -> None:
    """Remove the entry's repair issues with it, and the cards with the last one.

    The account's login cache goes with its last entry.
    """
    issues.async_clear(hass, entry)
    hass.data.get(issues.DATA_SILENT_SINCE, {}).pop(entry.entry_id, None)
    others = hass.config_entries.async_entries(DOMAIN)
    email = entry.data.get(CONF_EMAIL)
    if email and not any(
        other.entry_id != entry.entry_id and other.data.get(CONF_EMAIL) == email
        for other in others
    ):
        await hass.async_add_executor_job(remove_login_cache, hass, email)
    if not any(other.entry_id != entry.entry_id for other in others):
        await async_remove_frontend(hass)


def _remove_retired_entities(
    hass: HomeAssistant, entry: PrimeChargerConfigEntry
) -> None:
    registry = er.async_get(hass)
    for reg_entry in er.async_entries_for_config_entry(registry, entry.entry_id):
        if any(
            reg_entry.domain == platform and reg_entry.unique_id.endswith(suffix)
            for platform, suffix in RETIRED_ENTITIES
        ):
            registry.async_remove(reg_entry.entity_id)
