# CodeAlpha_Banking-System

An object-oriented **Banking System** implemented in **C++17** (`main.cpp`) with a live, shareable **Interactive Web App** (`docs/`) built for **CodeAlpha C++ Programming Internship — Task 4**.

## Live Hosted Web App (`docs/`)

- **Live URL (GitHub Pages)**: `https://kavingowtham07-web.github.io/CodeAlpha_Banking-System/`
- **Local preview**: Open [`docs/index.html`](docs/index.html) directly in any modern browser.
- **GitHub Pages setup**: In your repository **Settings → Pages**, select **Deploy from a branch** → `main` → `/docs`.

## Task 4 Requirements Implemented

1. **Object-Oriented Domain Classes (`Customer`, `Account`, `Transaction`)**:
   - **`Customer`**: `customerId`, `fullName`, `email`, `phone`, `address`, `createdAt`, and owned `accountNumbers` with profile update support.
   - **`Account`**: `accountNumber`, `customerId`, `type` (`CHECKING`, `SAVINGS`, `BUSINESS`), `balanceCents` (integer cents to eliminate floating-point rounding drift), `status` (`ACTIVE`, `FROZEN`, `CLOSED`), `createdAt`, and `transactions` history.
   - **`Transaction`**: `transactionId`, `accountNumber`, `type` (`DEPOSIT`, `WITHDRAWAL`, `TRANSFER_OUT`, `TRANSFER_IN`), `amountCents`, `balanceAfterCents`, `counterpartyAccount`, `description`, and `timestamp`.
2. **Customer & Account Management (`BankSystem`)**:
   - Create and update customer profiles with email uniqueness and contact validation.
   - Open Checking, Savings, or Business accounts with optional opening deposits.
   - Freeze/unfreeze active accounts and close zero-balance accounts.
3. **Deposits, Withdrawals & Atomic Fund Transfers**:
   - Validates positive amounts, active account status, and sufficient available balance.
   - Transfers validate both source and destination accounts before mutating either balance and record linked `TRANSFER_OUT` / `TRANSFER_IN` entries.
4. **Transaction History & Account Details**:
   - Persists transactions (`bank_data.db` in C++; `localStorage` + JSON/CSV export in the web app).
   - Displays account balances, combined customer balances, recent transactions, and detailed transaction receipts.

## Build & Run (C++ Console App)

### Using `g++` (MinGW / GCC / Linux / macOS)

```bash
g++ -std=c++17 -Wall -Wextra -O2 main.cpp -o banking_system
./banking_system
```

### Using `cl` (MSVC Developer Command Prompt)

```bat
cl /EHsc /std:c++17 main.cpp /Fe:banking_system.exe
banking_system.exe
```

### Run Automated Self-Tests

```bash
./banking_system --test
```
