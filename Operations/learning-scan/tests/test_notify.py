import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from notify import build_send_payload, send_message  # noqa: E402


class _FakeResp:
    def __init__(self, body):
        self._b = body.encode("utf-8")

    def read(self):
        return self._b

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class TestNotify(unittest.TestCase):
    def test_build_send_payload_shape(self):
        payload = build_send_payload(42, "hi", [("Do it", "ln:P-1:do"), ("Skip", "ln:P-1:skip")])
        self.assertEqual(payload["chat_id"], 42)
        self.assertEqual(payload["text"], "hi")
        kb = payload["reply_markup"]["inline_keyboard"]
        self.assertEqual(len(kb), 2)
        self.assertEqual(kb[0][0], {"text": "Do it", "callback_data": "ln:P-1:do"})

    def test_send_message_posts_and_parses(self):
        captured = {}

        def fake_opener(req, timeout=15):
            captured["url"] = req.full_url
            captured["body"] = json.loads(req.data.decode("utf-8"))
            captured["method"] = req.get_method()
            return _FakeResp(json.dumps({"ok": True, "result": {"message_id": 7}}))

        resp = send_message("TOK", 42, "hi", [("Do it", "ln:P-1:do"), ("Skip", "ln:P-1:skip")],
                            opener=fake_opener)
        self.assertTrue(resp["ok"])
        self.assertEqual(resp["result"]["message_id"], 7)
        self.assertIn("/botTOK/sendMessage", captured["url"])
        self.assertEqual(captured["method"], "POST")
        self.assertEqual(captured["body"]["chat_id"], 42)


if __name__ == "__main__":
    unittest.main()
