"""AWS-Powered Online Food Delivery Platform - Single-File Flask Backend.

Supports:
- Amazon DynamoDB persistence and AWS SNS notifications in AWS/production mode.
- Automatic or explicit local JSON persistence and simulated SNS logs for beginner-friendly local testing.
- Role-based access control (customer, restaurant, delivery, admin) with HMAC-SHA256 Bearer tokens.
- Serving the built React + Tailwind CSS production bundle from frontend/dist.
"""

from __future__ import annotations

import base64
from datetime import datetime, timezone
from decimal import Decimal
from functools import wraps
import hashlib
import hmac
import json
import os
from pathlib import Path
import threading
import time
import uuid

import boto3
from botocore.exceptions import BotoCoreError, ClientError, NoCredentialsError
from dotenv import load_dotenv
from flask import Flask, g, jsonify, request, send_from_directory
from flask_cors import CORS
from werkzeug.security import check_password_hash, generate_password_hash

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIST_DIR = BASE_DIR / "frontend" / "dist"

app = Flask(
    __name__,
    static_folder=str(FRONTEND_DIST_DIR) if FRONTEND_DIST_DIR.exists() else None,
    static_url_path="",
)
app.config["SECRET_KEY"] = os.getenv("SECRET_KEY", "dev-secret-change-in-production")

cors_origins = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
    if origin.strip()
]
CORS(app, resources={r"/api/*": {"origins": cors_origins}})

APP_MODE = os.getenv("APP_MODE", "auto").strip().lower()
AUTO_APPROVE_PARTNERS = os.getenv("AUTO_APPROVE_PARTNERS", "true").strip().lower() == "true"
LOCAL_DATA_FILE = Path(os.getenv("LOCAL_DATA_FILE", str(BASE_DIR / "local_data.json")))
if not LOCAL_DATA_FILE.is_absolute():
    LOCAL_DATA_FILE = BASE_DIR / LOCAL_DATA_FILE

AWS_REGION = os.getenv("AWS_REGION", "us-east-1")
DYNAMODB_USERS_TABLE = os.getenv("DYNAMODB_USERS_TABLE", "FoodDelivery_Users")
DYNAMODB_RESTAURANTS_TABLE = os.getenv(
    "DYNAMODB_RESTAURANTS_TABLE", "FoodDelivery_Restaurants"
)
DYNAMODB_MENU_TABLE = os.getenv("DYNAMODB_MENU_TABLE", "FoodDelivery_MenuItems")
DYNAMODB_ORDERS_TABLE = os.getenv("DYNAMODB_ORDERS_TABLE", "FoodDelivery_Orders")
SNS_TOPIC_ARN = os.getenv("SNS_TOPIC_ARN", "").strip()

TOKEN_TTL_SECONDS = 60 * 60 * 24  # 24 hours
DELIVERY_FEE = 29

FOOD_CATEGORIES = [
    "South Indian",
    "North Indian",
    "Biryanis",
    "Chinese",
    "Fast Food",
    "Desserts",
    "Beverages",
]

VALID_ROLES = {"customer", "restaurant", "delivery", "admin"}
ORDER_STATUSES = [
    "PLACED",
    "CONFIRMED",
    "PREPARING",
    "READY_FOR_PICKUP",
    "ASSIGNED",
    "PICKED_UP",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
]

RESTAURANT_TRANSITIONS = {
    "PLACED": {"CONFIRMED", "CANCELLED"},
    "CONFIRMED": {"PREPARING", "CANCELLED"},
    "PREPARING": {"READY_FOR_PICKUP", "CANCELLED"},
}

DELIVERY_TRANSITIONS = {
    "ASSIGNED": {"PICKED_UP"},
    "PICKED_UP": {"OUT_FOR_DELIVERY"},
    "OUT_FOR_DELIVERY": {"DELIVERED"},
}


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


def to_dynamo(value):
    """Recursively convert floats to Decimal for DynamoDB compatibility."""
    if isinstance(value, float):
        return Decimal(str(round(value, 2)))
    if isinstance(value, dict):
        return {k: to_dynamo(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [to_dynamo(v) for v in value]
    return value


def from_dynamo(value):
    """Recursively convert DynamoDB Decimal values back to int or float."""
    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    if isinstance(value, dict):
        return {k: from_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [from_dynamo(v) for v in value]
    return value


def b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def create_auth_token(user: dict) -> str:
    """Create a signed HMAC-SHA256 bearer token."""
    payload = {
        "sub": user["user_id"],
        "role": user["role"],
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    header_b64 = b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    payload_b64 = b64url_encode(json.dumps(payload).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(
        app.config["SECRET_KEY"].encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    return f"{header_b64}.{payload_b64}.{b64url_encode(sig)}"


def verify_auth_token(token: str) -> dict | None:
    """Verify HMAC-SHA256 token signature and expiration."""
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(
            app.config["SECRET_KEY"].encode("utf-8"), signing_input, hashlib.sha256
        ).digest()
        if not hmac.compare_digest(expected_sig, b64url_decode(sig_b64)):
            return None
        payload = json.loads(b64url_decode(payload_b64).decode("utf-8"))
        if payload.get("exp", 0) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def public_user(user: dict) -> dict:
    """Strip sensitive fields before returning user data to clients."""
    return {
        "user_id": user["user_id"],
        "email": user["email"],
        "name": user["name"],
        "phone": user.get("phone", ""),
        "address": user.get("address", ""),
        "role": user["role"],
        "vehicle_type": user.get("vehicle_type", ""),
        "approved": bool(user.get("approved", True)),
        "restaurant_id": user.get("restaurant_id"),
        "created_at": user.get("created_at"),
    }


class LocalJsonStore:
    """Thread-safe local JSON storage used when running without AWS."""

    def __init__(self, filepath: Path):
        self.filepath = filepath
        self.lock = threading.RLock()
        self.mode = "local"
        self._ensure_file()

    def _ensure_file(self) -> None:
        with self.lock:
            if not self.filepath.exists():
                initial = {
                    "users": {},
                    "restaurants": {},
                    "menu_items": {},
                    "orders": {},
                    "notifications": [],
                }
                self._write_raw(initial)

    def _read_raw(self) -> dict:
        with self.lock:
            self._ensure_file()
            with self.filepath.open("r", encoding="utf-8") as fh:
                return json.load(fh)

    def _write_raw(self, data: dict) -> None:
        with self.lock:
            self.filepath.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = self.filepath.with_suffix(".tmp")
            with tmp_path.open("w", encoding="utf-8") as fh:
                json.dump(data, fh, indent=2)
            # Retry replace briefly for Windows/OneDrive sync locks, then fall back to direct write
            for attempt in range(5):
                try:
                    tmp_path.replace(self.filepath)
                    return
                except PermissionError:
                    if attempt < 4:
                        time.sleep(0.05)
            with self.filepath.open("w", encoding="utf-8") as fh:
                json.dump(data, fh, indent=2)
            tmp_path.unlink(missing_ok=True)

    # --- Users ---
    def get_user_by_id(self, user_id: str) -> dict | None:
        return self._read_raw()["users"].get(user_id)

    def get_user_by_email(self, email: str) -> dict | None:
        email_norm = email.strip().lower()
        for user in self._read_raw()["users"].values():
            if user["email"].lower() == email_norm:
                return user
        return None

    def list_users(self) -> list[dict]:
        return list(self._read_raw()["users"].values())

    def put_user(self, user: dict) -> dict:
        with self.lock:
            data = self._read_raw()
            data["users"][user["user_id"]] = user
            self._write_raw(data)
            return user

    # --- Restaurants ---
    def get_restaurant(self, restaurant_id: str) -> dict | None:
        return self._read_raw()["restaurants"].get(restaurant_id)

    def get_restaurant_by_owner(self, owner_id: str) -> dict | None:
        for rest in self._read_raw()["restaurants"].values():
            if rest.get("owner_id") == owner_id:
                return rest
        return None

    def list_restaurants(self) -> list[dict]:
        return list(self._read_raw()["restaurants"].values())

    def put_restaurant(self, restaurant: dict) -> dict:
        with self.lock:
            data = self._read_raw()
            data["restaurants"][restaurant["restaurant_id"]] = restaurant
            self._write_raw(data)
            return restaurant

    # --- Menu Items ---
    def get_menu_item(self, item_id: str) -> dict | None:
        return self._read_raw()["menu_items"].get(item_id)

    def list_menu_items(self, restaurant_id: str | None = None) -> list[dict]:
        items = list(self._read_raw()["menu_items"].values())
        if restaurant_id:
            items = [i for i in items if i["restaurant_id"] == restaurant_id]
        return sorted(items, key=lambda i: (i.get("category", ""), i.get("name", "")))

    def put_menu_item(self, item: dict) -> dict:
        with self.lock:
            data = self._read_raw()
            data["menu_items"][item["item_id"]] = item
            self._write_raw(data)
            return item

    def delete_menu_item(self, item_id: str) -> bool:
        with self.lock:
            data = self._read_raw()
            if item_id in data["menu_items"]:
                del data["menu_items"][item_id]
                self._write_raw(data)
                return True
            return False

    # --- Orders ---
    def get_order(self, order_id: str) -> dict | None:
        return self._read_raw()["orders"].get(order_id)

    def list_orders(self) -> list[dict]:
        orders = list(self._read_raw()["orders"].values())
        return sorted(orders, key=lambda o: o.get("created_at", ""), reverse=True)

    def put_order(self, order: dict) -> dict:
        with self.lock:
            data = self._read_raw()
            data["orders"][order["order_id"]] = order
            self._write_raw(data)
            return order

    def claim_order(self, order_id: str, partner: dict) -> dict | None:
        with self.lock:
            data = self._read_raw()
            order = data["orders"].get(order_id)
            if not order:
                return None
            if order.get("status") != "READY_FOR_PICKUP" or order.get("delivery_partner_id"):
                return None
            now = utc_now_iso()
            order["delivery_partner_id"] = partner["user_id"]
            order["delivery_partner_name"] = partner["name"]
            order["delivery_partner_phone"] = partner.get("phone", "")
            order["status"] = "ASSIGNED"
            order["updated_at"] = now
            order.setdefault("status_history", []).append(
                {
                    "status": "ASSIGNED",
                    "timestamp": now,
                    "note": f"Assigned to delivery partner {partner['name']}",
                    "updated_by_role": "delivery",
                }
            )
            data["orders"][order_id] = order
            self._write_raw(data)
            return order

    # --- Notifications ---
    def add_notification(self, entry: dict) -> dict:
        with self.lock:
            data = self._read_raw()
            data.setdefault("notifications", []).insert(0, entry)
            data["notifications"] = data["notifications"][:200]
            self._write_raw(data)
            return entry

    def list_notifications(self) -> list[dict]:
        return self._read_raw().get("notifications", [])


class DynamoStore:
    """Amazon DynamoDB persistence layer using Boto3."""

    def __init__(self, region: str):
        self.mode = "aws"
        self.dynamodb = boto3.resource("dynamodb", region_name=region)
        self.users_table = self.dynamodb.Table(DYNAMODB_USERS_TABLE)
        self.restaurants_table = self.dynamodb.Table(DYNAMODB_RESTAURANTS_TABLE)
        self.menu_table = self.dynamodb.Table(DYNAMODB_MENU_TABLE)
        self.orders_table = self.dynamodb.Table(DYNAMODB_ORDERS_TABLE)
        # Validate connectivity & table existence immediately.
        self.users_table.load()
        self.restaurants_table.load()
        self.menu_table.load()
        self.orders_table.load()
        self._notif_lock = threading.RLock()
        self._recent_notifications: list[dict] = []

    def _scan_all(self, table, **kwargs) -> list[dict]:
        items: list[dict] = []
        response = table.scan(**kwargs)
        items.extend(response.get("Items", []))
        while "LastEvaluatedKey" in response:
            response = table.scan(
                ExclusiveStartKey=response["LastEvaluatedKey"], **kwargs
            )
            items.extend(response.get("Items", []))
        return [from_dynamo(item) for item in items]

    # --- Users ---
    def get_user_by_id(self, user_id: str) -> dict | None:
        resp = self.users_table.get_item(Key={"user_id": user_id})
        item = resp.get("Item")
        return from_dynamo(item) if item else None

    def get_user_by_email(self, email: str) -> dict | None:
        email_norm = email.strip().lower()
        items = self._scan_all(
            self.users_table,
            FilterExpression="email = :email",
            ExpressionAttributeValues={":email": email_norm},
        )
        return items[0] if items else None

    def list_users(self) -> list[dict]:
        return self._scan_all(self.users_table)

    def put_user(self, user: dict) -> dict:
        self.users_table.put_item(Item=to_dynamo(user))
        return user

    # --- Restaurants ---
    def get_restaurant(self, restaurant_id: str) -> dict | None:
        resp = self.restaurants_table.get_item(Key={"restaurant_id": restaurant_id})
        item = resp.get("Item")
        return from_dynamo(item) if item else None

    def get_restaurant_by_owner(self, owner_id: str) -> dict | None:
        items = self._scan_all(
            self.restaurants_table,
            FilterExpression="owner_id = :oid",
            ExpressionAttributeValues={":oid": owner_id},
        )
        return items[0] if items else None

    def list_restaurants(self) -> list[dict]:
        return self._scan_all(self.restaurants_table)

    def put_restaurant(self, restaurant: dict) -> dict:
        self.restaurants_table.put_item(Item=to_dynamo(restaurant))
        return restaurant

    # --- Menu Items ---
    def get_menu_item(self, item_id: str) -> dict | None:
        resp = self.menu_table.get_item(Key={"item_id": item_id})
        item = resp.get("Item")
        return from_dynamo(item) if item else None

    def list_menu_items(self, restaurant_id: str | None = None) -> list[dict]:
        if restaurant_id:
            items = self._scan_all(
                self.menu_table,
                FilterExpression="restaurant_id = :rid",
                ExpressionAttributeValues={":rid": restaurant_id},
            )
        else:
            items = self._scan_all(self.menu_table)
        return sorted(items, key=lambda i: (i.get("category", ""), i.get("name", "")))

    def put_menu_item(self, item: dict) -> dict:
        self.menu_table.put_item(Item=to_dynamo(item))
        return item

    def delete_menu_item(self, item_id: str) -> bool:
        resp = self.menu_table.delete_item(
            Key={"item_id": item_id}, ReturnValues="ALL_OLD"
        )
        return "Attributes" in resp

    # --- Orders ---
    def get_order(self, order_id: str) -> dict | None:
        resp = self.orders_table.get_item(Key={"order_id": order_id})
        item = resp.get("Item")
        return from_dynamo(item) if item else None

    def list_orders(self) -> list[dict]:
        orders = self._scan_all(self.orders_table)
        return sorted(orders, key=lambda o: o.get("created_at", ""), reverse=True)

    def put_order(self, order: dict) -> dict:
        self.orders_table.put_item(Item=to_dynamo(order))
        return order

    def claim_order(self, order_id: str, partner: dict) -> dict | None:
        now = utc_now_iso()
        history_entry = {
            "status": "ASSIGNED",
            "timestamp": now,
            "note": f"Assigned to delivery partner {partner['name']}",
            "updated_by_role": "delivery",
        }
        try:
            resp = self.orders_table.update_item(
                Key={"order_id": order_id},
                UpdateExpression=(
                    "SET delivery_partner_id = :pid, "
                    "delivery_partner_name = :pname, "
                    "delivery_partner_phone = :pphone, "
                    "#st = :assigned, "
                    "updated_at = :now, "
                    "status_history = list_append(if_not_exists(status_history, :empty), :hist)"
                ),
                ConditionExpression="#st = :ready AND attribute_not_exists(delivery_partner_id)",
                ExpressionAttributeNames={"#st": "status"},
                ExpressionAttributeValues={
                    ":pid": partner["user_id"],
                    ":pname": partner["name"],
                    ":pphone": partner.get("phone", ""),
                    ":assigned": "ASSIGNED",
                    ":ready": "READY_FOR_PICKUP",
                    ":now": now,
                    ":empty": [],
                    ":hist": [history_entry],
                },
                ReturnValues="ALL_NEW",
            )
            return from_dynamo(resp["Attributes"])
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return None
            raise

    # --- Notifications ---
    def add_notification(self, entry: dict) -> dict:
        with self._notif_lock:
            self._recent_notifications.insert(0, entry)
            self._recent_notifications = self._recent_notifications[:200]
        return entry

    def list_notifications(self) -> list[dict]:
        with self._notif_lock:
            return list(self._recent_notifications)


def init_store_and_sns():
    """Initialize DynamoDB/SNS or fall back to local JSON/log mode based on APP_MODE."""
    sns_client = None
    if APP_MODE == "local":
        return LocalJsonStore(LOCAL_DATA_FILE), None

    try:
        dynamo = DynamoStore(AWS_REGION)
        if SNS_TOPIC_ARN:
            sns_client = boto3.client("sns", region_name=AWS_REGION)
        return dynamo, sns_client
    except (NoCredentialsError, ClientError, BotoCoreError) as exc:
        if APP_MODE == "aws":
            raise RuntimeError(
                f"APP_MODE=aws requires valid AWS credentials and DynamoDB tables: {exc}"
            ) from exc
        app.logger.warning(
            "AWS DynamoDB not reachable (%s). Falling back to local JSON store at %s.",
            exc,
            LOCAL_DATA_FILE,
        )
        return LocalJsonStore(LOCAL_DATA_FILE), None


store, sns_client = init_store_and_sns()


def publish_notification(
    order: dict, subject: str, message: str, target_roles: list[str]
) -> dict:
    """Send an order/delivery notification via AWS SNS or local simulation."""
    entry = {
        "notification_id": f"NTF-{uuid.uuid4().hex[:8].upper()}",
        "order_id": order["order_id"],
        "restaurant_id": order["restaurant_id"],
        "customer_id": order["customer_id"],
        "delivery_partner_id": order.get("delivery_partner_id"),
        "target_roles": target_roles,
        "subject": subject[:100],
        "message": message,
        "channel": "aws_sns" if (sns_client and SNS_TOPIC_ARN) else "local_simulated",
        "sns_message_id": None,
        "timestamp": utc_now_iso(),
    }

    if sns_client and SNS_TOPIC_ARN:
        try:
            resp = sns_client.publish(
                TopicArn=SNS_TOPIC_ARN,
                Subject=entry["subject"],
                Message=json.dumps(
                    {
                        "order_id": order["order_id"],
                        "status": order["status"],
                        "restaurant": order["restaurant_name"],
                        "message": message,
                        "timestamp": entry["timestamp"],
                    }
                ),
                MessageAttributes={
                    "order_status": {
                        "DataType": "String",
                        "StringValue": order["status"],
                    }
                },
            )
            entry["sns_message_id"] = resp.get("MessageId")
        except (ClientError, BotoCoreError) as exc:
            app.logger.error("SNS publish failed: %s", exc)
            entry["channel"] = "sns_error_fallback"
            entry["error"] = str(exc)
    else:
        app.logger.info("[SNS-SIMULATED] %s | %s", entry["subject"], entry["message"])

    store.add_notification(entry)
    return entry


def build_catalog_items(now: str) -> list[dict]:
    """Return the curated catalog of menu items across all 7 food categories."""
    rest1_id = "rest-spice-01"
    rest2_id = "rest-brick-02"
    return [
        # --- South Indian ---
        {
            "item_id": "item-masala-dosa",
            "restaurant_id": rest1_id,
            "name": "Masala Dosa",
            "description": "Crispy fermented rice crepe stuffed with spiced potato masala, served with chutney and sambar.",
            "category": "South Indian",
            "price": 110,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/masala-dosa.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-plain-dosa",
            "restaurant_id": rest1_id,
            "name": "Plain Dosa",
            "description": "Golden crispy South Indian dosa roasted with ghee and paired with coconut chutney and sambar.",
            "category": "South Indian",
            "price": 80,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/plain-dosa.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-idli",
            "restaurant_id": rest1_id,
            "name": "Idli",
            "description": "Soft steamed rice-lentil cakes (3 pcs) served with hot vegetable sambar and duo chutneys.",
            "category": "South Indian",
            "price": 70,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/idli.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-vada",
            "restaurant_id": rest1_id,
            "name": "Vada",
            "description": "Crispy golden Medu Vada lentil donuts (2 pcs) spiced with black pepper and curry leaves.",
            "category": "South Indian",
            "price": 65,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/vada.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-puri",
            "restaurant_id": rest1_id,
            "name": "Puri",
            "description": "Fluffy deep-fried whole wheat puris (3 pcs) served with comforting potato bhaji masala.",
            "category": "South Indian",
            "price": 90,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/puri.jpg",
            "created_at": now,
            "updated_at": now,
        },
        # --- North Indian ---
        {
            "item_id": "item-paneer-butter-masala",
            "restaurant_id": rest1_id,
            "name": "Paneer Butter Masala",
            "description": "Soft cottage cheese cubes simmered in rich velvety tomato, butter, and cashew gravy.",
            "category": "North Indian",
            "price": 240,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/paneer-butter-masala.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-butter-naan",
            "restaurant_id": rest1_id,
            "name": "Butter Naan",
            "description": "Tandoor-baked leavened flatbread brushed generously with melted butter and fresh coriander.",
            "category": "North Indian",
            "price": 55,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/butter-naan.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-001",
            "restaurant_id": rest1_id,
            "name": "Butter Chicken Bowl",
            "description": "Tender tandoori chicken in creamy tomato-fenugreek gravy served over fragrant basmati rice.",
            "category": "North Indian",
            "price": 280,
            "is_veg": False,
            "available": True,
            "image_url": "/images/food/butter-chicken.jpg",
            "created_at": now,
            "updated_at": now,
        },
        # --- Biryanis ---
        {
            "item_id": "item-veg-biryani",
            "restaurant_id": rest1_id,
            "name": "Veg Biryani",
            "description": "Aromatic long-grain basmati rice slow-cooked with seasonal vegetables, saffron, and mint.",
            "category": "Biryanis",
            "price": 190,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/veg-biryani.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-chicken-biryani",
            "restaurant_id": rest1_id,
            "name": "Chicken Biryani",
            "description": "Authentic Hyderabadi dum biryani layered with marinated chicken, caramelized onions, and raita.",
            "category": "Biryanis",
            "price": 260,
            "is_veg": False,
            "available": True,
            "image_url": "/images/food/chicken-biryani.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-chicken-65",
            "restaurant_id": rest1_id,
            "name": "Chicken 65",
            "description": "Crispy South Indian spicy fried chicken bites tossed with curry leaves, garlic, and green chilies.",
            "category": "Biryanis",
            "price": 210,
            "is_veg": False,
            "available": True,
            "image_url": "/images/food/chicken-65.jpg",
            "created_at": now,
            "updated_at": now,
        },
        # --- Chinese ---
        {
            "item_id": "item-fried-rice",
            "restaurant_id": rest1_id,
            "name": "Fried Rice",
            "description": "Wok-tossed basmati rice with crunchy garden vegetables, spring onions, and soy-garlic seasoning.",
            "category": "Chinese",
            "price": 160,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/fried-rice.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-noodles",
            "restaurant_id": rest1_id,
            "name": "Noodles",
            "description": "Street-style Hakka noodles stir-fried on high flame with bell peppers, cabbage, and chili soy.",
            "category": "Chinese",
            "price": 160,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/noodles.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-gobi-manchurian",
            "restaurant_id": rest1_id,
            "name": "Gobi Manchurian",
            "description": "Crispy cauliflower florets tossed in tangy Indo-Chinese garlic-chili Manchurian glaze.",
            "category": "Chinese",
            "price": 170,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/gobi-manchurian.jpg",
            "created_at": now,
            "updated_at": now,
        },
        # --- Fast Food ---
        {
            "item_id": "item-pizza",
            "restaurant_id": rest1_id,
            "name": "Pizza",
            "description": "Hand-tossed stone-baked pizza topped with San Marzano sauce, melted mozzarella, and herbs.",
            "category": "Fast Food",
            "price": 249,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/pizza.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-burger",
            "restaurant_id": rest1_id,
            "name": "Burger",
            "description": "Juicy grilled patty with melted cheddar, crisp lettuce, tomato, and house burger sauce in a brioche bun.",
            "category": "Fast Food",
            "price": 149,
            "is_veg": False,
            "available": True,
            "image_url": "/images/food/burger.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-french-fries",
            "restaurant_id": rest1_id,
            "name": "French Fries",
            "description": "Golden crispy shoestring potato fries lightly salted and served with peri-peri dip.",
            "category": "Fast Food",
            "price": 99,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/french-fries.jpg",
            "created_at": now,
            "updated_at": now,
        },
        # --- Desserts ---
        {
            "item_id": "item-ice-cream",
            "restaurant_id": rest1_id,
            "name": "Ice Cream",
            "description": "Rich creamy Belgian vanilla bean & chocolate scoop topped with roasted nuts.",
            "category": "Desserts",
            "price": 95,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/ice-cream.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-gulab-jamun",
            "restaurant_id": rest1_id,
            "name": "Gulab Jamun",
            "description": "Warm melt-in-mouth khoya dumplings (2 pcs) soaked in cardamom-rose sugar syrup.",
            "category": "Desserts",
            "price": 85,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/gulab-jamun.jpg",
            "created_at": now,
            "updated_at": now,
        },
        # --- Beverages ---
        {
            "item_id": "item-milkshake",
            "restaurant_id": rest1_id,
            "name": "Milkshake",
            "description": "Thick chilled chocolate & berry cream milkshake topped with whipped cream.",
            "category": "Beverages",
            "price": 120,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/milkshake.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-fresh-juice",
            "restaurant_id": rest1_id,
            "name": "Fresh Juice",
            "description": "Cold-pressed Valencia orange juice with zero added sugar, served chilled.",
            "category": "Beverages",
            "price": 90,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/fresh-juice.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-004",
            "restaurant_id": rest1_id,
            "name": "Mango Lassi",
            "description": "Chilled Alphonso mango and creamy yogurt smoothie finished with crushed pistachios.",
            "category": "Beverages",
            "price": 95,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/mango-lassi.jpg",
            "created_at": now,
            "updated_at": now,
        },
        # --- Brick Oven Bistro specialties ---
        {
            "item_id": "item-005",
            "restaurant_id": rest2_id,
            "name": "Margherita Classica",
            "description": "Wood-fired sourdough pizza with San Marzano tomatoes, mozzarella, and fresh basil.",
            "category": "Fast Food",
            "price": 299,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/pizza.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-006",
            "restaurant_id": rest2_id,
            "name": "Truffle Mushroom Rigatoni",
            "description": "Al dente rigatoni tossed with roasted cremini mushrooms, cream, and parmesan.",
            "category": "Fast Food",
            "price": 340,
            "is_veg": True,
            "available": True,
            "image_url": "/images/food/rigatoni.jpg",
            "created_at": now,
            "updated_at": now,
        },
        {
            "item_id": "item-007",
            "restaurant_id": rest2_id,
            "name": "Pepperoni Hot Honey Pizza",
            "description": "Crispy cup pepperoni drizzled with chili-infused wildflower honey.",
            "category": "Fast Food",
            "price": 379,
            "is_veg": False,
            "available": True,
            "image_url": "/images/food/pepperoni-pizza.jpg",
            "created_at": now,
            "updated_at": now,
        },
    ]


CATEGORY_DEFAULT_IMAGES = {
    "South Indian": "/images/food/masala-dosa.jpg",
    "North Indian": "/images/food/paneer-butter-masala.jpg",
    "Biryanis": "/images/food/chicken-biryani.jpg",
    "Chinese": "/images/food/fried-rice.jpg",
    "Fast Food": "/images/food/pizza.jpg",
    "Desserts": "/images/food/gulab-jamun.jpg",
    "Beverages": "/images/food/milkshake.jpg",
}


def default_image_for_category(category: str) -> str:
    return CATEGORY_DEFAULT_IMAGES.get(category, "/images/food/paneer-butter-masala.jpg")


def ensure_catalog_items() -> None:
    """Ensure all curated categories, dishes, and image URLs exist in local storage."""
    now = utc_now_iso()
    existing_by_id = {item["item_id"]: item for item in store.list_menu_items()}
    # Remove old placeholder items replaced by dedicated catalog entries
    for legacy_id in ("item-002", "item-003"):
        if legacy_id in existing_by_id:
            store.delete_menu_item(legacy_id)

    for item in build_catalog_items(now):
        existing = existing_by_id.get(item["item_id"])
        if not existing or not existing.get("image_url") or float(existing.get("price", 0)) < 30:
            store.put_menu_item(item)

    # Backfill any custom user-created items that lack an image_url
    for item in existing_by_id.values():
        if item["item_id"] not in ("item-002", "item-003") and not item.get("image_url"):
            item["image_url"] = default_image_for_category(item.get("category", ""))
            store.put_menu_item(item)


def seed_demo_data() -> dict:
    """Populate realistic sample accounts, restaurants, and menus for local testing."""
    if store.list_restaurants():
        ensure_catalog_items()
        return {"seeded": False, "message": "Catalog updated with latest menu items."}

    now = utc_now_iso()

    # Admin account
    admin_user = {
        "user_id": "usr-admin-01",
        "email": "admin@foodcloud.local",
        "password_hash": generate_password_hash("demo1234"),
        "name": "Platform Admin",
        "phone": "+91-98765-00100",
        "address": "HQ",
        "role": "admin",
        "approved": True,
        "created_at": now,
    }
    store.put_user(admin_user)

    # Customer account
    customer_user = {
        "user_id": "usr-cust-01",
        "email": "customer@foodcloud.local",
        "password_hash": generate_password_hash("demo1234"),
        "name": "Aarav Sharma",
        "phone": "+91-98765-00101",
        "address": "42 MG Road, Indiranagar, Bengaluru",
        "role": "customer",
        "approved": True,
        "created_at": now,
    }
    store.put_user(customer_user)

    # Delivery partner account
    delivery_user = {
        "user_id": "usr-deliv-01",
        "email": "driver@foodcloud.local",
        "password_hash": generate_password_hash("demo1234"),
        "name": "Maya Lin",
        "phone": "+91-98765-00102",
        "address": "Downtown Hub",
        "role": "delivery",
        "vehicle_type": "Electric Scooter",
        "approved": True,
        "created_at": now,
    }
    store.put_user(delivery_user)

    # Restaurant 1 + Owner
    rest1_id = "rest-spice-01"
    rest1_owner = {
        "user_id": "usr-rest-01",
        "email": "spice@foodcloud.local",
        "password_hash": generate_password_hash("demo1234"),
        "name": "Priya Patel",
        "phone": "+91-98765-00103",
        "address": "48 Market Street",
        "role": "restaurant",
        "restaurant_id": rest1_id,
        "approved": True,
        "created_at": now,
    }
    store.put_user(rest1_owner)
    store.put_restaurant(
        {
            "restaurant_id": rest1_id,
            "owner_id": rest1_owner["user_id"],
            "name": "Saffron & Spice Kitchen",
            "cuisine": "Indian & Multi-Cuisine",
            "description": "South Indian tiffins, North Indian curries, Hyderabadi biryanis, Indo-Chinese, fast food, desserts & fresh beverages.",
            "address": "48 Market Street",
            "phone": "+91-98765-00103",
            "is_open": True,
            "approved": True,
            "rating": 4.8,
            "delivery_time_mins": 25,
            "created_at": now,
        }
    )

    # Restaurant 2 + Owner
    rest2_id = "rest-brick-02"
    rest2_owner = {
        "user_id": "usr-rest-02",
        "email": "pizza@foodcloud.local",
        "password_hash": generate_password_hash("demo1234"),
        "name": "Marco Rossi",
        "phone": "+91-98765-00104",
        "address": "112 Pine Boulevard",
        "role": "restaurant",
        "restaurant_id": rest2_id,
        "approved": True,
        "created_at": now,
    }
    store.put_user(rest2_owner)
    store.put_restaurant(
        {
            "restaurant_id": rest2_id,
            "owner_id": rest2_owner["user_id"],
            "name": "Brick Oven Bistro",
            "cuisine": "Italian & Fast Food",
            "description": "Wood-fired sourdough pizzas and handcrafted pasta.",
            "address": "112 Pine Boulevard",
            "phone": "+91-98765-00104",
            "is_open": True,
            "approved": True,
            "rating": 4.7,
            "delivery_time_mins": 30,
            "created_at": now,
        }
    )

    for item in build_catalog_items(now):
        store.put_menu_item(item)

    return {"seeded": True, "message": "Demo accounts, restaurants, and menus created."}


if store.mode == "local":
    if not store.list_users():
        seed_demo_data()
    else:
        ensure_catalog_items()


def require_auth(roles: list[str] | None = None, require_approved: bool = True):
    """Enforce Bearer token authentication, role membership, and partner approval."""

    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            auth_header = request.headers.get("Authorization", "")
            if not auth_header.startswith("Bearer "):
                return jsonify({"error": "Authentication required."}), 401
            token = auth_header[7:].strip()
            payload = verify_auth_token(token)
            if not payload:
                return jsonify({"error": "Invalid or expired token."}), 401
            user = store.get_user_by_id(payload["sub"])
            if not user:
                return jsonify({"error": "Account not found."}), 401
            if roles and user["role"] not in roles:
                return jsonify(
                    {
                        "error": f"Access denied. Required role: {', '.join(roles)}."
                    }
                ), 403
            if require_approved and user["role"] in {"restaurant", "delivery"} and not user.get("approved", True):
                return jsonify(
                    {
                        "error": "Your partner account is pending administrator approval."
                    }
                ), 403
            g.current_user = user
            return fn(*args, **kwargs)

        return wrapper

    return decorator


# ---------------------------------------------------------------------------
# Health & Demo Endpoints
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health_check():
    return jsonify(
        {
            "status": "ok",
            "mode": store.mode,
            "storage_backend": "dynamodb" if store.mode == "aws" else "local_json",
            "sns_enabled": bool(sns_client and SNS_TOPIC_ARN),
            "auto_approve_partners": AUTO_APPROVE_PARTNERS,
        }
    )


@app.post("/api/demo/seed")
def trigger_demo_seed():
    if store.mode != "local":
        return jsonify({"error": "Demo seed is only enabled in local mode."}), 403
    result = seed_demo_data()
    return jsonify(result)


# ---------------------------------------------------------------------------
# Authentication Endpoints
# ---------------------------------------------------------------------------
@app.post("/api/auth/register")
def register():
    body = request.get_json(silent=True) or {}
    email = (body.get("email") or "").strip().lower()
    password = body.get("password") or ""
    name = (body.get("name") or "").strip()
    phone = (body.get("phone") or "").strip()
    address = (body.get("address") or "").strip()
    role = (body.get("role") or "customer").strip().lower()

    if not email or "@" not in email:
        return jsonify({"error": "A valid email address is required."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters."}), 400
    if not name:
        return jsonify({"error": "Name is required."}), 400
    if role not in {"customer", "restaurant", "delivery"}:
        return jsonify(
            {"error": "Role must be customer, restaurant, or delivery."}
        ), 400
    if store.get_user_by_email(email):
        return jsonify({"error": "An account with this email already exists."}), 409

    now = utc_now_iso()
    user_id = f"usr-{uuid.uuid4().hex[:10]}"
    approved = True if role == "customer" else AUTO_APPROVE_PARTNERS

    restaurant = None
    restaurant_id = None
    if role == "restaurant":
        restaurant_name = (body.get("restaurant_name") or "").strip()
        cuisine = (body.get("cuisine") or "Multi-Cuisine").strip()
        rest_address = (body.get("restaurant_address") or address).strip()
        if not restaurant_name:
            return jsonify({"error": "Restaurant name is required."}), 400
        if not rest_address:
            return jsonify({"error": "Restaurant address is required."}), 400
        restaurant_id = f"rest-{uuid.uuid4().hex[:10]}"
        restaurant = {
            "restaurant_id": restaurant_id,
            "owner_id": user_id,
            "name": restaurant_name,
            "cuisine": cuisine,
            "description": (body.get("description") or "").strip(),
            "address": rest_address,
            "phone": phone,
            "is_open": True,
            "approved": approved,
            "rating": 4.5,
            "delivery_time_mins": 30,
            "created_at": now,
        }
        store.put_restaurant(restaurant)

    user = {
        "user_id": user_id,
        "email": email,
        "password_hash": generate_password_hash(password),
        "name": name,
        "phone": phone,
        "address": address,
        "role": role,
        "vehicle_type": (body.get("vehicle_type") or "").strip() if role == "delivery" else "",
        "approved": approved,
        "restaurant_id": restaurant_id,
        "created_at": now,
    }
    store.put_user(user)
    token = create_auth_token(user)
    return (
        jsonify(
            {
                "token": token,
                "user": public_user(user),
                "restaurant": restaurant,
            }
        ),
        201,
    )


@app.post("/api/auth/login")
def login():
    body = request.get_json(silent=True) or {}
    email = (body.get("email") or "").strip().lower()
    password = body.get("password") or ""
    if not email or not password:
        return jsonify({"error": "Email and password are required."}), 400

    user = store.get_user_by_email(email)
    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Invalid email or password."}), 401

    restaurant = None
    if user["role"] == "restaurant":
        restaurant = store.get_restaurant_by_owner(user["user_id"])

    token = create_auth_token(user)
    return jsonify(
        {
            "token": token,
            "user": public_user(user),
            "restaurant": restaurant,
        }
    )


@app.get("/api/auth/me")
@require_auth(require_approved=False)
def get_me():
    user = g.current_user
    restaurant = (
        store.get_restaurant_by_owner(user["user_id"])
        if user["role"] == "restaurant"
        else None
    )
    return jsonify({"user": public_user(user), "restaurant": restaurant})


# ---------------------------------------------------------------------------
# Public Restaurant & Menu Browsing Endpoints
# ---------------------------------------------------------------------------
@app.get("/api/restaurants")
def list_restaurants():
    query = (request.args.get("q") or "").strip().lower()
    cuisine = (request.args.get("cuisine") or "").strip().lower()

    restaurants = [r for r in store.list_restaurants() if r.get("approved", True)]
    if query:
        restaurants = [
            r
            for r in restaurants
            if query in r["name"].lower()
            or query in r.get("cuisine", "").lower()
            or query in r.get("description", "").lower()
        ]
    if cuisine and cuisine != "all":
        restaurants = [r for r in restaurants if r.get("cuisine", "").lower() == cuisine]

    all_menu = store.list_menu_items()
    menu_counts: dict[str, int] = {}
    for item in all_menu:
        if item.get("available", True):
            rid = item["restaurant_id"]
            menu_counts[rid] = menu_counts.get(rid, 0) + 1

    enriched = []
    for r in restaurants:
        entry = dict(r)
        entry["available_items_count"] = menu_counts.get(r["restaurant_id"], 0)
        enriched.append(entry)
    return jsonify({"restaurants": enriched})


@app.get("/api/restaurants/<restaurant_id>")
def get_restaurant_detail(restaurant_id: str):
    restaurant = store.get_restaurant(restaurant_id)
    if not restaurant or not restaurant.get("approved", True):
        return jsonify({"error": "Restaurant not found."}), 404
    menu = store.list_menu_items(restaurant_id)
    return jsonify({"restaurant": restaurant, "menu": menu})


@app.get("/api/menu")
def list_public_menu():
    """Return all available menu items across approved restaurants with filtering."""
    query = (request.args.get("q") or "").strip().lower()
    category = (request.args.get("category") or "").strip().lower()
    restaurant_id = (request.args.get("restaurant_id") or "").strip()
    veg_only = (request.args.get("veg") or "").strip().lower() == "true"

    restaurants_map = {
        r["restaurant_id"]: r
        for r in store.list_restaurants()
        if r.get("approved", True)
    }

    items = []
    for item in store.list_menu_items():
        rest = restaurants_map.get(item["restaurant_id"])
        if not rest:
            continue
        if restaurant_id and item["restaurant_id"] != restaurant_id:
            continue
        if category and category != "all" and item.get("category", "").lower() != category:
            continue
        if veg_only and not item.get("is_veg", False):
            continue
        if query:
            haystack = (
                f"{item['name']} {item.get('description', '')} "
                f"{item.get('category', '')} {rest['name']}"
            ).lower()
            if query not in haystack:
                continue
        enriched = dict(item)
        if not enriched.get("image_url"):
            enriched["image_url"] = default_image_for_category(
                enriched.get("category", "")
            )
        enriched["restaurant_name"] = rest["name"]
        enriched["restaurant_is_open"] = rest.get("is_open", True)
        items.append(enriched)

    return jsonify({"categories": FOOD_CATEGORIES, "items": items})


# ---------------------------------------------------------------------------
# Restaurant Owner Dashboard & Menu Management
# ---------------------------------------------------------------------------
@app.get("/api/restaurant/my")
@require_auth(roles=["restaurant"], require_approved=False)
def get_my_restaurant():
    restaurant = store.get_restaurant_by_owner(g.current_user["user_id"])
    if not restaurant:
        return jsonify({"error": "Restaurant profile not found."}), 404
    menu = store.list_menu_items(restaurant["restaurant_id"])
    return jsonify({"restaurant": restaurant, "menu": menu})


@app.put("/api/restaurant/my")
@require_auth(roles=["restaurant"])
def update_my_restaurant():
    restaurant = store.get_restaurant_by_owner(g.current_user["user_id"])
    if not restaurant:
        return jsonify({"error": "Restaurant profile not found."}), 404
    body = request.get_json(silent=True) or {}

    for field in ("name", "cuisine", "description", "address", "phone"):
        if field in body and isinstance(body[field], str):
            val = body[field].strip()
            if field in {"name", "address"} and not val:
                return jsonify({"error": f"{field} cannot be empty."}), 400
            restaurant[field] = val

    if "is_open" in body:
        restaurant["is_open"] = bool(body["is_open"])
    if "delivery_time_mins" in body:
        try:
            restaurant["delivery_time_mins"] = max(10, int(body["delivery_time_mins"]))
        except (TypeError, ValueError):
            return jsonify({"error": "Invalid delivery_time_mins."}), 400

    store.put_restaurant(restaurant)
    return jsonify({"restaurant": restaurant})


@app.post("/api/restaurant/menu")
@require_auth(roles=["restaurant"])
def create_menu_item():
    restaurant = store.get_restaurant_by_owner(g.current_user["user_id"])
    if not restaurant:
        return jsonify({"error": "Restaurant profile not found."}), 404

    body = request.get_json(silent=True) or {}
    name = (body.get("name") or "").strip()
    if not name:
        return jsonify({"error": "Menu item name is required."}), 400
    try:
        price = round(float(body.get("price", 0)), 2)
    except (TypeError, ValueError):
        return jsonify({"error": "Valid numeric price is required."}), 400
    if price <= 0:
        return jsonify({"error": "Price must be greater than 0."}), 400

    now = utc_now_iso()
    category = (body.get("category") or "South Indian").strip() or "South Indian"
    item = {
        "item_id": f"item-{uuid.uuid4().hex[:10]}",
        "restaurant_id": restaurant["restaurant_id"],
        "name": name,
        "description": (body.get("description") or "").strip(),
        "category": category,
        "price": price,
        "is_veg": bool(body.get("is_veg", False)),
        "available": bool(body.get("available", True)),
        "image_url": (body.get("image_url") or "").strip()
        or default_image_for_category(category),
        "created_at": now,
        "updated_at": now,
    }
    store.put_menu_item(item)
    return jsonify({"item": item}), 201


@app.put("/api/restaurant/menu/<item_id>")
@require_auth(roles=["restaurant"])
def update_menu_item(item_id: str):
    restaurant = store.get_restaurant_by_owner(g.current_user["user_id"])
    item = store.get_menu_item(item_id)
    if not item or not restaurant or item["restaurant_id"] != restaurant["restaurant_id"]:
        return jsonify({"error": "Menu item not found."}), 404

    body = request.get_json(silent=True) or {}
    for field in ("name", "description", "category", "image_url"):
        if field in body and isinstance(body[field], str):
            val = body[field].strip()
            if field == "name" and not val:
                return jsonify({"error": "Item name cannot be empty."}), 400
            item[field] = val

    if "price" in body:
        try:
            price = round(float(body["price"]), 2)
        except (TypeError, ValueError):
            return jsonify({"error": "Invalid price."}), 400
        if price <= 0:
            return jsonify({"error": "Price must be greater than 0."}), 400
        item["price"] = price

    if "is_veg" in body:
        item["is_veg"] = bool(body["is_veg"])
    if "available" in body:
        item["available"] = bool(body["available"])

    item["updated_at"] = utc_now_iso()
    store.put_menu_item(item)
    return jsonify({"item": item})


@app.delete("/api/restaurant/menu/<item_id>")
@require_auth(roles=["restaurant"])
def delete_menu_item(item_id: str):
    restaurant = store.get_restaurant_by_owner(g.current_user["user_id"])
    item = store.get_menu_item(item_id)
    if not item or not restaurant or item["restaurant_id"] != restaurant["restaurant_id"]:
        return jsonify({"error": "Menu item not found."}), 404
    store.delete_menu_item(item_id)
    return jsonify({"deleted": True, "item_id": item_id})


# ---------------------------------------------------------------------------
# Orders & Status Workflow Endpoints
# ---------------------------------------------------------------------------
def user_can_access_order(user: dict, order: dict) -> bool:
    role = user["role"]
    if role == "admin":
        return True
    if role == "customer":
        return order["customer_id"] == user["user_id"]
    if role == "restaurant":
        return order["restaurant_id"] == user.get("restaurant_id")
    if role == "delivery":
        return order.get("delivery_partner_id") == user["user_id"] or (
            order["status"] == "READY_FOR_PICKUP" and not order.get("delivery_partner_id")
        )
    return False


@app.post("/api/orders")
@require_auth(roles=["customer"])
def create_order():
    customer = g.current_user
    body = request.get_json(silent=True) or {}
    restaurant_id = (body.get("restaurant_id") or "").strip()
    delivery_address = (body.get("delivery_address") or customer.get("address") or "").strip()
    raw_items = body.get("items") or []

    if not restaurant_id:
        return jsonify({"error": "restaurant_id is required."}), 400
    if not delivery_address:
        return jsonify({"error": "Delivery address is required."}), 400
    if not isinstance(raw_items, list) or not raw_items:
        return jsonify({"error": "At least one item is required."}), 400

    restaurant = store.get_restaurant(restaurant_id)
    if not restaurant or not restaurant.get("approved", True):
        return jsonify({"error": "Restaurant not found."}), 404
    if not restaurant.get("is_open", True):
        return jsonify({"error": "This restaurant is currently closed."}), 400

    order_items = []
    subtotal = 0.0
    for entry in raw_items:
        item_id = entry.get("item_id")
        try:
            qty = int(entry.get("quantity", 0))
        except (TypeError, ValueError):
            return jsonify({"error": "Invalid item quantity."}), 400
        if qty < 1 or qty > 50:
            return jsonify({"error": "Item quantity must be between 1 and 50."}), 400

        menu_item = store.get_menu_item(item_id)
        if not menu_item or menu_item["restaurant_id"] != restaurant_id:
            return jsonify({"error": f"Menu item {item_id} not found for this restaurant."}), 400
        if not menu_item.get("available", True):
            return jsonify({"error": f"{menu_item['name']} is currently unavailable."}), 400

        line_subtotal = round(float(menu_item["price"]) * qty, 2)
        subtotal = round(subtotal + line_subtotal, 2)
        order_items.append(
            {
                "item_id": menu_item["item_id"],
                "name": menu_item["name"],
                "price": round(float(menu_item["price"]), 2),
                "quantity": qty,
                "subtotal": line_subtotal,
            }
        )

    total_amount = round(subtotal + DELIVERY_FEE, 2)
    now = utc_now_iso()
    order_id = f"ORD-{uuid.uuid4().hex[:6].upper()}"
    order = {
        "order_id": order_id,
        "customer_id": customer["user_id"],
        "customer_name": customer["name"],
        "customer_phone": customer.get("phone", ""),
        "delivery_address": delivery_address,
        "notes": (body.get("notes") or "").strip(),
        "restaurant_id": restaurant["restaurant_id"],
        "restaurant_name": restaurant["name"],
        "restaurant_address": restaurant.get("address", ""),
        "items": order_items,
        "subtotal": subtotal,
        "delivery_fee": DELIVERY_FEE,
        "total_amount": total_amount,
        "status": "PLACED",
        "status_history": [
            {
                "status": "PLACED",
                "timestamp": now,
                "note": "Order placed by customer",
                "updated_by_role": "customer",
            }
        ],
        "created_at": now,
        "updated_at": now,
    }
    store.put_order(order)

    publish_notification(
        order=order,
        subject=f"New Order {order_id} Placed",
        message=(
            f"Customer {customer['name']} placed order {order_id} at "
            f"{restaurant['name']} (₹{total_amount:.0f})."
        ),
        target_roles=["customer", "restaurant"],
    )
    return jsonify({"order": order}), 201


@app.get("/api/orders")
@require_auth()
def list_orders():
    user = g.current_user
    role = user["role"]
    orders = store.list_orders()

    if role == "customer":
        filtered = [o for o in orders if o["customer_id"] == user["user_id"]]
    elif role == "restaurant":
        rid = user.get("restaurant_id")
        filtered = [o for o in orders if o["restaurant_id"] == rid]
    elif role == "delivery":
        filtered = [o for o in orders if o.get("delivery_partner_id") == user["user_id"]]
    else:
        filtered = orders

    return jsonify({"orders": filtered})


@app.get("/api/orders/<order_id>")
@require_auth()
def get_order_detail(order_id: str):
    order = store.get_order(order_id)
    if not order or not user_can_access_order(g.current_user, order):
        return jsonify({"error": "Order not found."}), 404
    return jsonify({"order": order})


@app.patch("/api/orders/<order_id>/status")
@require_auth(roles=["customer", "restaurant", "delivery"])
def update_order_status(order_id: str):
    user = g.current_user
    role = user["role"]
    order = store.get_order(order_id)
    if not order or not user_can_access_order(user, order):
        return jsonify({"error": "Order not found."}), 404

    body = request.get_json(silent=True) or {}
    next_status = (body.get("status") or "").strip().upper()
    if next_status not in ORDER_STATUSES:
        return jsonify({"error": "Invalid order status."}), 400

    current_status = order["status"]
    allowed = False
    if role == "customer":
        allowed = current_status == "PLACED" and next_status == "CANCELLED"
    elif role == "restaurant":
        allowed = next_status in RESTAURANT_TRANSITIONS.get(current_status, set())
    elif role == "delivery":
        if order.get("delivery_partner_id") != user["user_id"]:
            return jsonify({"error": "Order is not assigned to you."}), 403
        allowed = next_status in DELIVERY_TRANSITIONS.get(current_status, set())

    if not allowed:
        return (
            jsonify(
                {
                    "error": f"Role '{role}' cannot transition order from {current_status} to {next_status}."
                }
            ),
            400,
        )

    now = utc_now_iso()
    note = (body.get("note") or f"Status updated to {next_status}").strip()
    order["status"] = next_status
    order["updated_at"] = now
    order.setdefault("status_history", []).append(
        {
            "status": next_status,
            "timestamp": now,
            "note": note,
            "updated_by_role": role,
        }
    )
    store.put_order(order)

    target_roles = ["customer", "restaurant"]
    if next_status == "READY_FOR_PICKUP" or order.get("delivery_partner_id"):
        target_roles.append("delivery")

    publish_notification(
        order=order,
        subject=f"Order {order_id}: {next_status.replace('_', ' ')}",
        message=f"Order {order_id} ({order['restaurant_name']}) is now {next_status}. {note}",
        target_roles=target_roles,
    )
    return jsonify({"order": order})


# ---------------------------------------------------------------------------
# Delivery Partner Endpoints
# ---------------------------------------------------------------------------
@app.get("/api/delivery/available")
@require_auth(roles=["delivery"])
def list_available_deliveries():
    orders = [
        o
        for o in store.list_orders()
        if o["status"] == "READY_FOR_PICKUP" and not o.get("delivery_partner_id")
    ]
    return jsonify({"orders": orders})


@app.post("/api/delivery/orders/<order_id>/accept")
@require_auth(roles=["delivery"])
def accept_delivery(order_id: str):
    partner = g.current_user
    updated = store.claim_order(order_id, partner)
    if not updated:
        return (
            jsonify(
                {
                    "error": "Order is no longer available for pickup or already assigned."
                }
            ),
            409,
        )

    publish_notification(
        order=updated,
        subject=f"Order {order_id} Assigned to Driver",
        message=(
            f"Delivery partner {partner['name']} accepted order {order_id} "
            f"for {updated['customer_name']}."
        ),
        target_roles=["customer", "restaurant", "delivery"],
    )
    return jsonify({"order": updated})


# ---------------------------------------------------------------------------
# Notifications & Partner Approval Admin Endpoints
# ---------------------------------------------------------------------------
@app.get("/api/notifications")
@require_auth(require_approved=False)
def list_notifications():
    user = g.current_user
    role = user["role"]
    all_notifs = store.list_notifications()
    if role == "admin":
        filtered = all_notifs
    elif role == "customer":
        filtered = [n for n in all_notifs if n.get("customer_id") == user["user_id"]]
    elif role == "restaurant":
        filtered = [
            n
            for n in all_notifs
            if n.get("restaurant_id") == user.get("restaurant_id")
        ]
    elif role == "delivery":
        filtered = [
            n
            for n in all_notifs
            if n.get("delivery_partner_id") == user["user_id"]
            or "delivery" in n.get("target_roles", [])
        ]
    else:
        filtered = []
    return jsonify({"notifications": filtered[:50]})


@app.get("/api/admin/partners")
@require_auth(roles=["admin"])
def list_partners():
    users = [
        public_user(u)
        for u in store.list_users()
        if u["role"] in {"restaurant", "delivery"}
    ]
    restaurants = {r["owner_id"]: r for r in store.list_restaurants()}
    for u in users:
        if u["role"] == "restaurant":
            u["restaurant"] = restaurants.get(u["user_id"])
    return jsonify({"partners": users})


@app.patch("/api/admin/partners/<user_id>/approval")
@require_auth(roles=["admin"])
def update_partner_approval(user_id: str):
    user = store.get_user_by_id(user_id)
    if not user or user["role"] not in {"restaurant", "delivery"}:
        return jsonify({"error": "Partner account not found."}), 404
    body = request.get_json(silent=True) or {}
    approved = bool(body.get("approved", True))
    user["approved"] = approved
    store.put_user(user)

    if user["role"] == "restaurant":
        rest = store.get_restaurant_by_owner(user_id)
        if rest:
            rest["approved"] = approved
            store.put_restaurant(rest)

    return jsonify({"partner": public_user(user)})


# ---------------------------------------------------------------------------
# Serve Built React Frontend in Production (EC2 / Gunicorn)
# ---------------------------------------------------------------------------
@app.get("/")
def serve_frontend_index():
    if FRONTEND_DIST_DIR.exists():
        return send_from_directory(str(FRONTEND_DIST_DIR), "index.html")
    return jsonify(
        {
            "message": "AWS Food Delivery API is running. Build frontend/dist or run Vite dev server on port 5173."
        }
    )


@app.errorhandler(404)
def handle_not_found(error):
    if request.path.startswith("/api/"):
        return jsonify({"error": "API endpoint not found."}), 404
    if FRONTEND_DIST_DIR.exists():
        candidate = FRONTEND_DIST_DIR / request.path.lstrip("/")
        if candidate.is_file():
            return send_from_directory(str(FRONTEND_DIST_DIR), request.path.lstrip("/"))
        return send_from_directory(str(FRONTEND_DIST_DIR), "index.html")
    return jsonify({"error": "Resource not found."}), 404


if __name__ == "__main__":
    port = int(os.getenv("PORT", "5000"))
    debug = os.getenv("FLASK_ENV", "development") == "development"
    app.run(host="0.0.0.0", port=port, debug=debug)
