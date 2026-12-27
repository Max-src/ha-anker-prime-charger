"""The dashboard cards: their files, their resource and their websocket command."""

from __future__ import annotations

import asyncio

from aiohttp import web
from aiohttp.test_utils import make_mocked_request
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.test_util.aiohttp import AiohttpClientMocker
from pytest_homeassistant_custom_component.typing import (
    ClientSessionGenerator,
    WebSocketGenerator,
)

from custom_components.anker_prime_charger import frontend
from custom_components.anker_prime_charger.const import DOMAIN
from custom_components.anker_prime_charger.frontend import (
    CACHE_CONTROL,
    CARDS_MODULE,
    WWW,
    CardFilesView,
    async_load_cards,
    async_remove_frontend,
)
from homeassistant.components.lovelace.const import LOVELACE_DATA
from homeassistant.core import HomeAssistant
from homeassistant.helpers.http import KEY_HASS
from homeassistant.setup import async_setup_component

from .conftest import ENTRY_DATA, SN, STOCK_THEME_URL, FakeCloud, fresh_link
from .helpers import device_id, entity_id


async def charger(hass: HomeAssistant, ws: WebSocketGenerator, **data: str) -> dict:
    client = await ws(hass)
    await client.send_json_auto_id({"type": "anker_prime_charger/charger", **data})
    return await client.receive_json()


async def test_command_gives_the_ports_entities(
    hass: HomeAssistant,
    setup_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """Each physical port with the entities of its readings, by unique id."""
    msg = await charger(hass, hass_ws_client, device_id=device_id(hass))
    assert msg["success"]
    result = msg["result"]
    assert result["device_id"] == device_id(hass)
    assert result["total_power"] == entity_id(hass, "sensor", "total_output_power")
    assert [(p["id"], p["label"], p["usb_c"]) for p in result["ports"]] == [
        ("c1", "C1", True),
        ("c2", "C2", True),
        ("c3", "C3", True),
        ("c4", "C4", True),
        ("a1", "A1", False),
        ("a2", "A2", False),
    ]
    a2 = result["ports"][5]
    assert a2["connected"] == entity_id(hass, "binary_sensor", "usba_2_status")
    for reading in ("power", "voltage", "current"):
        assert a2[reading] == entity_id(hass, "sensor", f"usba_2_{reading}")
    # one switch for both USB-A ports (the charger switches them together)
    usba_switch = entity_id(hass, "switch", "usba_switch")
    assert [p["switch"] for p in result["ports"][4:]] == [usba_switch, usba_switch]
    assert result["ports"][0]["switch"] == entity_id(hass, "switch", "usbc_1_switch")
    # the connected device: USB-C only
    assert a2["device"] is None
    assert result["ports"][0]["device"] == entity_id(
        hass, "sensor", "usbc_1_connected_device"
    )


async def test_command_gives_the_screen_entities(
    hass: HomeAssistant,
    setup_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """The page it shows and the clock screensaver's settings, for the 3D card."""
    screen = (await charger(hass, hass_ws_client))["result"]["screen"]
    assert screen == {
        "page": entity_id(hass, "sensor", "screen_page"),
        "theme": entity_id(hass, "select", "theme_id"),
        "time_display": entity_id(hass, "switch", "time_display"),
        "clock_format": entity_id(hass, "select", "clock_mode"),
        "brightness": entity_id(hass, "number", "display_brightness"),
        "wake": entity_id(hass, "button", "wake_screen"),
    }


async def screensaver(
    hass: HomeAssistant, ws: WebSocketGenerator, theme: str | None = None
) -> dict:
    client = await ws(hass)
    message = {"type": "anker_prime_charger/screensaver"}
    if theme is not None:
        message["theme"] = theme
    await client.send_json_auto_id(message)
    msg = await client.receive_json()
    assert msg["success"], msg
    return msg["result"]


async def test_screensaver_of_each_kind(
    hass: HomeAssistant,
    cloud: FakeCloud,
    setup_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """A stock theme, a Standard Style, a custom image: each picture's key."""
    assert await screensaver(hass, hass_ws_client) == {
        "kind": "stock",
        "name": "Futuristic - Celestial",
        "image_key": "stock:948897111:https://example.com/stock/celestial.jpg",
    }

    cloud.mqtt.deliver({"clock_settings": 0xC2, "theme_id": 47833})  # Standard Style 3
    await hass.async_block_till_done()
    assert await screensaver(hass, hass_ws_client) == {
        "kind": "style_3",
        "name": "Standard Style - Theme 3",
        "image_key": None,
    }

    cloud.mqtt.deliver({"clock_settings": 0xC5, "theme_id": 47833})  # custom image
    await hass.async_block_till_done()
    assert await screensaver(hass, hass_ws_client) == {
        "kind": "custom",
        "name": "Custom - Custom 2",
        "image_key": "custom:47833:/custom/x.jpg",
    }


async def test_screensaver_by_name(
    hass: HomeAssistant,
    cloud: FakeCloud,
    setup_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """Asked by name: that theme's, whichever is selected (none: unknown)."""
    assert await screensaver(hass, hass_ws_client, "Custom - Custom 2") == {
        "kind": "custom",
        "name": "Custom - Custom 2",
        "image_key": "custom:47833:/custom/x.jpg",
    }
    assert await screensaver(hass, hass_ws_client, "Standard Style - Theme 2") == {
        "kind": "style_2",
        "name": "Standard Style - Theme 2",
        "image_key": None,
    }
    assert await screensaver(hass, hass_ws_client, "No such theme") == {
        "kind": None,
        "name": None,
        "image_key": None,
    }


async def test_screensaver_picture_by_name(
    hass: HomeAssistant,
    aioclient_mock: AiohttpClientMocker,  # before the setup: its web session
    cloud: FakeCloud,
    setup_entry: MockConfigEntry,
    hass_client: ClientSessionGenerator,
) -> None:
    """?theme=<name>: that theme's picture, not the selected one's."""
    aioclient_mock.get(fresh_link("/custom/x.jpg"), content=b"custom")
    client = await hass_client()
    url = f"/api/anker_prime_charger/screensaver_image/{device_id(hass)}"
    resp = await client.get(url, params={"theme": "Custom - Custom 2"})
    assert resp.status == 200
    assert await resp.read() == b"custom"
    assert resp.headers["X-Image-Key"] == "custom:47833:/custom/x.jpg"
    resp = await client.get(url, params={"theme": "Standard Style - Theme 1"})
    assert resp.status == 404  # drawn by the charger: no picture


async def test_screensaver_picture_is_kept(
    hass: HomeAssistant,
    aioclient_mock: AiohttpClientMocker,  # before the setup: its web session
    cloud: FakeCloud,
    setup_entry: MockConfigEntry,
    hass_client: ClientSessionGenerator,
) -> None:
    """Served with its key, fetched from Anker once per picture."""
    aioclient_mock.get(
        STOCK_THEME_URL, content=b"stock", headers={"Content-Type": "image/jpeg"}
    )
    aioclient_mock.get(fresh_link("/custom/x.jpg"), content=b"custom")
    client = await hass_client()
    url = f"/api/anker_prime_charger/screensaver_image/{device_id(hass)}"

    for _ in range(2):
        resp = await client.get(url)
        assert resp.status == 200
        assert await resp.read() == b"stock"
        assert (
            resp.headers["X-Image-Key"]
            == "stock:948897111:https://example.com/stock/celestial.jpg"
        )
        assert resp.headers["Content-Type"] == "image/jpeg"
    assert aioclient_mock.call_count == 1  # the second from memory

    cloud.mqtt.deliver({"clock_settings": 0xC5, "theme_id": 47833})  # custom image
    await hass.async_block_till_done()
    resp = await client.get(url)
    assert await resp.read() == b"custom"
    assert resp.headers["X-Image-Key"] == "custom:47833:/custom/x.jpg"

    cloud.mqtt.deliver({"clock_settings": 0xC2})  # a Standard Style: no picture
    await hass.async_block_till_done()
    assert (await client.get(url)).status == 404
    assert (await client.get(f"{url}x")).status == 404  # not a charger


async def test_screensaver_picture_needs_login(
    hass: HomeAssistant,
    setup_entry: MockConfigEntry,
    hass_client_no_auth: ClientSessionGenerator,
) -> None:
    """The user's own pictures: not without logging in."""
    client = await hass_client_no_auth()
    resp = await client.get(
        f"/api/anker_prime_charger/screensaver_image/{device_id(hass)}"
    )
    assert resp.status == 401


async def test_screensaver_picture_unavailable(
    hass: HomeAssistant,
    aioclient_mock: AiohttpClientMocker,  # before the setup: its web session
    setup_entry: MockConfigEntry,
    hass_client: ClientSessionGenerator,
) -> None:
    """Anker's storage failing: a bad gateway, asked again next time."""
    aioclient_mock.get(STOCK_THEME_URL, status=403)
    client = await hass_client()
    url = f"/api/anker_prime_charger/screensaver_image/{device_id(hass)}"
    assert (await client.get(url)).status == 502
    assert setup_entry.runtime_data.screensaver_image is None


async def test_screensaver_picture_too_large(
    hass: HomeAssistant,
    aioclient_mock: AiohttpClientMocker,  # before the setup: its web session
    setup_entry: MockConfigEntry,
    hass_client: ClientSessionGenerator,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Something much larger than a clock picture: not read to the end, not kept."""
    monkeypatch.setattr(frontend, "MAX_IMAGE_SIZE", 10)
    aioclient_mock.get(STOCK_THEME_URL, content=b"x" * 11)
    client = await hass_client()
    url = f"/api/anker_prime_charger/screensaver_image/{device_id(hass)}"
    assert (await client.get(url)).status == 502
    assert setup_entry.runtime_data.screensaver_image is None


async def test_screensaver_picture_unexpected_error(
    hass: HomeAssistant,
    aioclient_mock: AiohttpClientMocker,  # before the setup: its web session
    setup_entry: MockConfigEntry,
    hass_client: ClientSessionGenerator,
) -> None:
    """Any failure of the download: a bad gateway, not a server error."""
    aioclient_mock.get(STOCK_THEME_URL, exc=ValueError("unexpected"))
    client = await hass_client()
    url = f"/api/anker_prime_charger/screensaver_image/{device_id(hass)}"
    assert (await client.get(url)).status == 502


async def test_screensaver_picture_downloaded_once(
    hass: HomeAssistant,
    aioclient_mock: AiohttpClientMocker,  # before the setup: its web session
    setup_entry: MockConfigEntry,
    hass_client: ClientSessionGenerator,
) -> None:
    """Two cards asking at once: one download."""
    aioclient_mock.get(STOCK_THEME_URL, content=b"stock")
    client = await hass_client()
    url = f"/api/anker_prime_charger/screensaver_image/{device_id(hass)}"
    responses = await asyncio.gather(client.get(url), client.get(url))
    assert [resp.status for resp in responses] == [200, 200]
    assert aioclient_mock.call_count == 1


async def test_command_without_device_gives_the_first_charger(
    hass: HomeAssistant,
    setup_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """A card with no charger chosen shows the first one."""
    msg = await charger(hass, hass_ws_client)
    assert msg["result"]["device_id"] == device_id(hass)


async def test_command_for_another_device_fails(
    hass: HomeAssistant,
    setup_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """A device that isn't a charger (a port, say) is not found."""
    msg = await charger(hass, hass_ws_client, device_id=device_id(hass, "usbc_1"))
    assert not msg["success"]
    assert msg["error"]["code"] == "not_found"


async def test_cards_are_served(
    hass: HomeAssistant,
    setup_entry: MockConfigEntry,
    hass_client_no_auth: ClientSessionGenerator,
) -> None:
    """www/ files without login, revalidated on each load; nothing else."""
    client = await hass_client_no_auth()
    resp = await client.get(CARDS_MODULE)
    assert resp.status == 200
    assert resp.headers["Content-Type"].startswith("text/javascript")
    assert resp.headers["Cache-Control"] == CACHE_CONTROL
    assert await resp.text() == (WWW / "cards.js").read_text(encoding="utf-8")

    for path in (
        "missing.js",
        "..%2F__init__.py",
        "..%2Fmanifest.json",
        "%2E%2E/%2E%2E/configuration.yaml",
    ):
        resp = await client.get(f"/anker_prime_charger/{path}")
        # 400: Home Assistant's own filter refused it before the view
        assert resp.status in (400, 404), path


async def test_view_refuses_files_outside_www(hass: HomeAssistant) -> None:
    """The view's own guard, behind Home Assistant's filter."""
    app = web.Application()
    app[KEY_HASS] = hass
    view = CardFilesView()
    for path in ("../__init__.py", "../manifest.json", "lib/../../const.py", "x.py"):
        request = make_mocked_request("GET", f"/anker_prime_charger/{path}", app=app)
        with pytest.raises(web.HTTPNotFound):
            await view.get(request, path)


async def test_every_card_file_exists() -> None:
    """The module and each file it loads, so a missing one fails here."""
    for name in (
        "cards.js",
        "card-base.js",
        "card-editor.js",
        "charger.js",
        "charger-3d-card.js",
        "charger-model.js",
        "charger-screensaver.js",
        "charger-outputs-card.js",
        "registration.js",
        "screensaver-store.js",
        "strings.js",
        "styles.js",
        "lib/lit-all.js",
    ):
        assert (WWW / name).is_file(), name


async def test_cards_are_a_dashboard_resource_until_removed(
    hass: HomeAssistant, cloud: FakeCloud, entry: MockConfigEntry
) -> None:
    """Registered once (also after a restart), removed with the last charger."""
    assert await async_setup_component(hass, "lovelace", {})
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    resources = hass.data[LOVELACE_DATA].resources
    urls = [item["url"] for item in resources.async_items()]
    assert urls.count(CARDS_MODULE) == 1

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert CARDS_MODULE not in [item["url"] for item in resources.async_items()]

    # a charger added again, without a restart: the cards are back
    again = MockConfigEntry(domain=DOMAIN, unique_id=SN, data=dict(ENTRY_DATA))
    again.add_to_hass(hass)
    assert await hass.config_entries.async_setup(again.entry_id)
    await hass.async_block_till_done()
    urls = [item["url"] for item in resources.async_items()]
    assert urls.count(CARDS_MODULE) == 1


async def test_injected_cards_are_removed_with_the_last_charger(
    hass: HomeAssistant,
) -> None:
    """Resources in YAML: the module injected in the page goes too."""
    from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, UrlManager

    changes: list[tuple[str, str]] = []
    hass.config.components.add("frontend")
    hass.data[DATA_EXTRA_MODULE_URL] = UrlManager(
        lambda change, url: changes.append((change, url)), [CARDS_MODULE]
    )
    await async_remove_frontend(hass)
    assert CARDS_MODULE not in hass.data[DATA_EXTRA_MODULE_URL].urls
    await async_remove_frontend(hass)  # not there any more: nothing to do
    assert changes == [("removed", CARDS_MODULE)]
    await async_load_cards(hass)
    await async_load_cards(hass)  # there already: nothing to do
    assert changes == [("removed", CARDS_MODULE), ("added", CARDS_MODULE)]
