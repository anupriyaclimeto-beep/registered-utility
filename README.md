# CPCB EPR Registered Entities Utility (Standalone Desktop App)

Dedicated standalone desktop application for **CPCB EPR Registered Entities Sync, Live Portal Verification, Diff Tracking, and Zoho WorkDrive Export**.

---

## 🚀 Key Features

### 1. 🔄 Master Dump & Live Sync (Twice Daily)
- **1-Click Sync**: Directly queries CPCB EPR portal's endpoint (`/cpcbpwp/api/v1/pwp/sales/getCompanyNames`) to fetch registered Producers, Importers, and Brand Owners.
- **Diff Tracking**: Automatically detects:
  - Total registered entities.
  - **New additions** since the last dump.
  - **Removed / inactive** entities.
- **Timestamped Excel Generation**:
  - Format: `YYYYMMDD_HHMMSS - CPCB_All_Entities.xlsx`
  - Sheets included:
    1. `All Entities` (Legal Name, Trade Name, Entity Type, Registration/Application No, State, District, Address, Entity ID)
    2. `New Additions` (Entities added since previous run)
    3. `Removed Entities` (Entities present previously but missing now)
    4. `Summary` (Timestamp, Counts, Breakdown)
- **Automatic Zoho WorkDrive Save**:
  - Automatically saves to: `Z:\Shared with Me\EPR Compliance\000 MASTER DATA\Plastic DB Dump\`
  - Offline fallback to local user data folder.

### 2. ⚡ Instant "Download Last List"
- Download the last generated Excel file in 1 second without hitting the portal again.

### 3. 👥 Party Matcher (Bulk Client Check)
- Drag & Drop client's buyer / supplier list (Excel / CSV).
- Maps **Party Name** and/or **GSTIN**.
- Matches against the latest master data in **2 to 5 seconds** (with live portal fallback).
- Instantly marks each party as:
  - `Registered` (with exact CPCB Application No, Legal Name, Entity Type, Address, State, District)
  - `Unregistered`
- Filter by All / Registered / Unregistered.
- Export result directly to a clean Excel report.

### 4. 🔐 Seamless CPCB Session Management
- Integrated 1-click **CPCB Portal Session** launcher.
- Remembers active browser session so team members don't need to re-login repeatedly.

---

## 💻 How to Run

### Method 1: 1-Click Launch (Recommended for Team)
Double-click `run-utility.bat` in this folder.

### Method 2: Command Line
```bash
npm start
```

Or for development with live reload:
```bash
npm run electron:dev
```

