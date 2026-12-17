# AWS-Powered Online Food Delivery Platform

A full-stack online food delivery web application built with **React + Tailwind CSS** on the frontend and a **single-file Python Flask** backend integrated with **Amazon DynamoDB** and **AWS SNS**, designed for deployment on **AWS EC2**.

For easy local development and testing without an active AWS account, the backend automatically supports a **local JSON persistence + simulated SNS notification fallback mode** (`APP_MODE=auto` or `APP_MODE=local`).

---

## 1. Technology Stack

| Component | Technology | Purpose |
| --- | --- | --- |
| Frontend | React + Tailwind CSS (Vite) | Customer, restaurant, delivery, and admin UI |
| Backend | Python Flask (`app.py`) | REST APIs, RBAC auth, business logic, static bundle serving |
| Hosting | AWS EC2 + Gunicorn | Production application hosting |
| Database | Amazon DynamoDB | Stores users, restaurants, menu items, and orders |
| Notifications | AWS SNS | Publishes order & delivery lifecycle notifications |
| Local Fallback | `local_data.json` + in-app log | Run and test end-to-end locally before AWS setup |

---

## 2. Project Structure

```text
.
├── app.py                     # Single-file Flask backend (API + DynamoDB/SNS + local fallback)
├── requirements.txt           # Python dependencies
├── README.md                  # Complete local + AWS setup & deployment guide
├── .env.example               # Environment variables template
├── .gitignore
├── iam-policy.json            # IAM permissions for DynamoDB tables & SNS topic
├── food-delivery.service      # systemd unit file for Gunicorn on EC2
└── frontend/
    ├── package.json
    ├── index.html
    ├── vite.config.js
    ├── tailwind.config.js
    ├── postcss.config.js
    └── src/
        ├── main.jsx
        ├── index.css
        ├── api.js
        ├── App.jsx
        └── components/
            ├── AuthModal.jsx
            ├── CustomerView.jsx
            ├── RestaurantDashboard.jsx
            ├── DeliveryDashboard.jsx
            ├── AdminDashboard.jsx
            ├── OrderTimeline.jsx
            └── NotificationDrawer.jsx
```

---

## 3. Main Functionalities

- **Customer Registration & Login**: Account creation, JWT-style HMAC-SHA256 Bearer auth, profile address & phone.
- **Restaurant Registration & Dashboard**: Restaurant profile management, open/closed toggle, incoming order queue.
- **Menu Creation & Updates**: Add, edit, toggle availability, and delete menu items with Veg/Non-Veg badges and categories.
- **Customer Food Browsing & Ordering**: Search restaurants, filter by cuisine, add items to cart, checkout with server-side price verification.
- **Order Status Management**: Lifecycle transitions (`PLACED` -> `CONFIRMED` -> `PREPARING` -> `READY_FOR_PICKUP` -> `ASSIGNED` -> `PICKED_UP` -> `OUT_FOR_DELIVERY` -> `DELIVERED` or `CANCELLED`).
- **Delivery Partner Dashboard**: Claim `READY_FOR_PICKUP` orders and update pickup/delivery milestones.
- **Order & Delivery Notifications (AWS SNS)**: Publishes notifications via `boto3` SNS in AWS mode or records simulated SNS events in local mode.
- **Role-Based Access Control (RBAC)**: Enforced across `customer`, `restaurant`, `delivery`, and `admin` roles, with configurable partner approval (`AUTO_APPROVE_PARTNERS`).
- **Order History & Tracking**: Live status timeline stepper, timestamps, assigned driver info, and notification history.

---

## 4. Running Locally (No AWS Account Required)

### Prerequisites
- Python 3.10+ (`python --version`)
- Node.js 18+ and npm (`node --version`, `npm --version`)

### Step 1: Configure environment
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
By default, `APP_MODE=auto` falls back to `local_data.json` and simulated SNS notifications when AWS credentials/tables are not configured.

### Step 2: Start the Flask backend
```bash
python -m venv venv
# Windows PowerShell:
.\venv\Scripts\Activate.ps1
# macOS / Linux:
# source venv/bin/activate

pip install -r requirements.txt
python app.py
```
The backend runs at `http://localhost:5000`.

### Step 3: Start the React frontend
In a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173` in your browser.

### Demo Accounts (Seeded Automatically in Local Mode)
Password for all demo accounts: `demo1234`
- **Customer**: `customer@foodcloud.local`
- **Restaurant (Saffron & Spice Kitchen)**: `spice@foodcloud.local`
- **Restaurant (Brick Oven Bistro)**: `pizza@foodcloud.local`
- **Delivery Partner**: `driver@foodcloud.local`
- **Admin**: `admin@foodcloud.local`

---

## 5. AWS Setup & EC2 Deployment (6 Milestones)

### Milestone 1: Push Project to GitHub
```bash
git init
git add .
git commit -m "Initial AWS Food Delivery Platform"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

### Milestone 2: Create Amazon DynamoDB Tables
In the AWS Console (**DynamoDB -> Tables -> Create table**, same region e.g. `us-east-1`), create 4 tables with **On-demand** capacity and String (`S`) partition keys:
1. `FoodDelivery_Users` -> Partition key: `user_id`
2. `FoodDelivery_Restaurants` -> Partition key: `restaurant_id`
3. `FoodDelivery_MenuItems` -> Partition key: `item_id`
4. `FoodDelivery_Orders` -> Partition key: `order_id`

### Milestone 3: Create AWS SNS Topic & Subscription
1. Open **Amazon SNS -> Topics -> Create topic** (Standard).
2. Name it `FoodDeliveryNotifications`.
3. Copy the Topic ARN (e.g., `arn:aws:sns:us-east-1:123456789012:FoodDeliveryNotifications`).
4. Create an **Email** subscription under the topic and **confirm** the subscription email from your inbox.

### Milestone 4: Create IAM Role for EC2
1. Open **IAM -> Policies -> Create policy -> JSON** and paste the contents of `iam-policy.json` (update region/account if restricting ARNs).
2. Open **IAM -> Roles -> Create role -> AWS service -> EC2**, attach the new policy, and name it `FoodDeliveryEC2Role`.

### Milestone 5: Launch EC2 & Deploy Application
1. Launch an **Amazon Linux 2023** (or Ubuntu) EC2 instance (`t2.micro` / `t3.micro`) with `FoodDeliveryEC2Role` attached.
2. Security Group inbound rules: allow **SSH (22)** from your IP and **Custom TCP (5000)** (or HTTP 80 via Nginx reverse proxy).
3. SSH into EC2 and install dependencies:
   ```bash
   sudo dnf update -y
   sudo dnf install -y git python3 python3-pip nodejs npm
   git clone https://github.com/<your-username>/<your-repo>.git AWS_Food_Delivery_Project
   cd AWS_Food_Delivery_Project

   # Build React frontend for production
   cd frontend && npm install && npm run build && cd ..

   # Setup Python virtualenv
   python3 -m venv venv
   source venv/bin/activate
   pip install -r requirements.txt
   ```
4. Create `.env`:
   ```bash
   cp .env.example .env
   ```
   Update `.env` with:
   - `FLASK_ENV=production`
   - `APP_MODE=aws`
   - `SECRET_KEY=<strong-random-string>`
   - `AWS_REGION=us-east-1`
   - `SNS_TOPIC_ARN=<your-sns-topic-arn>`
   - `AUTO_APPROVE_PARTNERS=false` (recommended in production)

5. Install and start the systemd service:
   ```bash
   sudo cp food-delivery.service /etc/systemd/system/food-delivery.service
   sudo systemctl daemon-reload
   sudo systemctl enable food-delivery
   sudo systemctl start food-delivery
   sudo systemctl status food-delivery
   ```

### Milestone 6: Verify Deployment
- Visit `http://<EC2-PUBLIC-IP>:5000/api/health` and confirm `"mode": "aws"`, `"storage_backend": "dynamodb"`, `"sns_enabled": true`.
- Open `http://<EC2-PUBLIC-IP>:5000` in your browser, register accounts, place an order, and confirm SNS email notifications arrive.
