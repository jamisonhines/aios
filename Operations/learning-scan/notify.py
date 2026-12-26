"""Push a proactive Telegram nudge with inline buttons via the Bot API. Stdlib only.
The opener is injectable so the payload builder and the POST can be tested offline."""
import json
import urllib.request

_API = "https://api.telegram.org/bot{token}/sendMessage"


def build_send_payload(chat_id, text, buttons):
    """buttons: list of (label, callback_data). One button per row (vertical stack)."""
    keyboard = [[{"text": label, "callback_data": data}] for label, data in buttons]
    return {
        "chat_id": chat_id,
        "text": text,
        "reply_markup": {"inline_keyboard": keyboard},
    }


def send_message(token, chat_id, text, buttons, *, opener=urllib.request.urlopen, timeout=15):
    """POST the nudge to Telegram. Returns the parsed response dict. Raises on transport
    error (the caller logs and stays silent rather than crashing the scan)."""
    try:
        cid = int(chat_id)
    except (TypeError, ValueError):
        cid = chat_id
    payload = build_send_payload(cid, text, buttons)
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        _API.format(token=token),
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with opener(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))
