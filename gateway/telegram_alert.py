import os
import time
import requests
from dotenv import load_dotenv

load_dotenv()

BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN")
CHAT_ID = os.getenv("TELEGRAM_CHAT_ID")

_last_alert_time = 0
ALERT_COOLDOWN_SEC = 15


def send_missing_alert(missing_items: list[str], mode: str = "University Day", node_id: str = "entryway_node_01") -> bool:
    """ส่งแจ้งเตือนของที่ขาดเข้า Telegram พร้อมระบบ Cooldown"""
    global _last_alert_time

    if not BOT_TOKEN or not CHAT_ID:
        print("[Telegram] Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID in .env")
        return False

    now = time.time()
    if now - _last_alert_time < ALERT_COOLDOWN_SEC:
        print("[Telegram] Skipped (cooldown active)")
        return False

    items_text = "\n".join(f"• {item}" for item in missing_items)
    message = (
        f"🚨 <b>Don't Forget Alert!</b>\n"
        f"โหมด: <b>{mode}</b> ({node_id})\n\n"
        f"คุณกำลังจะออกจากห้อง แต่ยังลืมสิ่งของต่อไปนี้:\n"
        f"{items_text}\n\n"
        f"⚠️ กรุณาหยิบของให้ครบก่อนออกจากห้อง"
    )

    url = f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage"
    payload = {
        "chat_id": CHAT_ID,
        "text": message,
        "parse_mode": "HTML",
    }

    try:
        res = requests.post(url, json=payload, timeout=5)
        res.raise_for_status()
        _last_alert_time = now
        print("[Telegram] Alert sent successfully")
        return True
    except requests.RequestException as e:
        print(f"[Telegram] Failed to send alert: {e}")
        return False


if __name__ == "__main__":
    send_missing_alert(
        missing_items=["Student Card", "Wallet"],
        mode="University Day",
        node_id="entryway_node_01",
    )