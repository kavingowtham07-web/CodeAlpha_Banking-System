'use strict';

const STORAGE_KEY = 'codealpha_banking_system_v1';

const AccountType = Object.freeze({
  CHECKING: 'CHECKING',
  SAVINGS: 'SAVINGS',
  BUSINESS: 'BUSINESS',
});

const AccountStatus = Object.freeze({
  ACTIVE: 'ACTIVE',
  FROZEN: 'FROZEN',
  CLOSED: 'CLOSED',
});

const TransactionType = Object.freeze({
  DEPOSIT: 'DEPOSIT',
  WITHDRAWAL: 'WITHDRAWAL',
  TRANSFER_OUT: 'TRANSFER_OUT',
  TRANSFER_IN: 'TRANSFER_IN',
});

function formatCurrency(cents) {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  const grouped = dollars.toLocaleString('en-US');
  return `${negative ? '-' : ''}$${grouped}.${rem}`;
}

function parseDollarsToCents(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  if (s.startsWith('$')) s = s.slice(1).trim();
  s = s.replaceAll(',', '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  const dollars = Number.parseInt(whole, 10);
  if (!Number.isSafeInteger(dollars) || dollars > 1_000_000_000) return null;
  const cents = Number.parseInt(frac.padEnd(2, '0'), 10);
  return dollars * 100 + cents;
}

function isValidEmail(email) {
  const s = String(email ?? '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function isValidPhone(phone) {
  const s = String(phone ?? '').trim();
  if (!/^[\d+\-() ]+$/.test(s)) return false;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function formatTimestamp(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

class Transaction {
  constructor({
    transactionId,
    accountNumber,
    type,
    amountCents,
    balanceAfterCents,
    counterpartyAccount = '',
    description = '',
    timestamp = new Date().toISOString(),
  }) {
    this.transactionId = transactionId;
    this.accountNumber = accountNumber;
    this.type = type;
    this.amountCents = amountCents;
    this.balanceAfterCents = balanceAfterCents;
    this.counterpartyAccount = counterpartyAccount;
    this.description = description;
    this.timestamp = timestamp;
  }

  isCredit() {
    return this.type === TransactionType.DEPOSIT || this.type === TransactionType.TRANSFER_IN;
  }

  toJSON() {
    return {
      transactionId: this.transactionId,
      accountNumber: this.accountNumber,
      type: this.type,
      amountCents: this.amountCents,
      balanceAfterCents: this.balanceAfterCents,
      counterpartyAccount: this.counterpartyAccount,
      description: this.description,
      timestamp: this.timestamp,
    };
  }
}

class Account {
  constructor({
    accountNumber,
    customerId,
    type = AccountType.CHECKING,
    balanceCents = 0,
    status = AccountStatus.ACTIVE,
    createdAt = new Date().toISOString(),
    transactions = [],
  }) {
    this.accountNumber = accountNumber;
    this.customerId = customerId;
    this.type = type;
    this.balanceCents = balanceCents;
    this.status = status;
    this.createdAt = createdAt;
    this.transactions = transactions.map((t) => (t instanceof Transaction ? t : new Transaction(t)));
  }

  ensureActive() {
    if (this.status === AccountStatus.FROZEN) {
      throw new Error(`Account ${this.accountNumber} is frozen.`);
    }
    if (this.status === AccountStatus.CLOSED) {
      throw new Error(`Account ${this.accountNumber} is closed.`);
    }
  }

  deposit(amountCents, transactionId, note = '', timestamp = new Date().toISOString()) {
    this.ensureActive();
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new Error('Deposit amount must be greater than $0.00.');
    }
    this.balanceCents += amountCents;
    const tx = new Transaction({
      transactionId,
      accountNumber: this.accountNumber,
      type: TransactionType.DEPOSIT,
      amountCents,
      balanceAfterCents: this.balanceCents,
      description: note || 'Cash / direct deposit',
      timestamp,
    });
    this.transactions.push(tx);
    return tx;
  }

  withdraw(amountCents, transactionId, note = '', timestamp = new Date().toISOString()) {
    this.ensureActive();
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new Error('Withdrawal amount must be greater than $0.00.');
    }
    if (amountCents > this.balanceCents) {
      throw new Error(
        `Insufficient funds in ${this.accountNumber} (Available: ${formatCurrency(this.balanceCents)}).`
      );
    }
    this.balanceCents -= amountCents;
    const tx = new Transaction({
      transactionId,
      accountNumber: this.accountNumber,
      type: TransactionType.WITHDRAWAL,
      amountCents,
      balanceAfterCents: this.balanceCents,
      description: note || 'Account withdrawal',
      timestamp,
    });
    this.transactions.push(tx);
    return tx;
  }

  applyTransferOut(
    amountCents,
    toAccountNumber,
    transactionId,
    note = '',
    timestamp = new Date().toISOString()
  ) {
    this.ensureActive();
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new Error('Transfer amount must be greater than $0.00.');
    }
    if (amountCents > this.balanceCents) {
      throw new Error(
        `Insufficient funds in source account ${this.accountNumber} (Available: ${formatCurrency(this.balanceCents)}).`
      );
    }
    this.balanceCents -= amountCents;
    const tx = new Transaction({
      transactionId,
      accountNumber: this.accountNumber,
      type: TransactionType.TRANSFER_OUT,
      amountCents,
      balanceAfterCents: this.balanceCents,
      counterpartyAccount: toAccountNumber,
      description: note || `Transfer to ${toAccountNumber}`,
      timestamp,
    });
    this.transactions.push(tx);
    return tx;
  }

  applyTransferIn(
    amountCents,
    fromAccountNumber,
    transactionId,
    note = '',
    timestamp = new Date().toISOString()
  ) {
    this.ensureActive();
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new Error('Transfer amount must be greater than $0.00.');
    }
    this.balanceCents += amountCents;
    const tx = new Transaction({
      transactionId,
      accountNumber: this.accountNumber,
      type: TransactionType.TRANSFER_IN,
      amountCents,
      balanceAfterCents: this.balanceCents,
      counterpartyAccount: fromAccountNumber,
      description: note || `Transfer from ${fromAccountNumber}`,
      timestamp,
    });
    this.transactions.push(tx);
    return tx;
  }

  setStatus(newStatus) {
    if (this.status === AccountStatus.CLOSED && newStatus !== AccountStatus.CLOSED) {
      throw new Error('Closed accounts cannot be reopened.');
    }
    if (newStatus === AccountStatus.CLOSED && this.balanceCents !== 0) {
      throw new Error(
        `Account balance must be $0.00 before closing (current balance: ${formatCurrency(this.balanceCents)}).`
      );
    }
    this.status = newStatus;
  }

  getRecentTransactions(limit = 10) {
    const copy = [...this.transactions].reverse();
    return limit > 0 ? copy.slice(0, limit) : copy;
  }

  toJSON() {
    return {
      accountNumber: this.accountNumber,
      customerId: this.customerId,
      type: this.type,
      balanceCents: this.balanceCents,
      status: this.status,
      createdAt: this.createdAt,
      transactions: this.transactions.map((t) => t.toJSON()),
    };
  }
}

class Customer {
  constructor({
    customerId,
    fullName,
    email,
    phone,
    address,
    createdAt = new Date().toISOString(),
    accountNumbers = [],
  }) {
    this.customerId = customerId;
    this.fullName = fullName;
    this.email = email;
    this.phone = phone;
    this.address = address;
    this.createdAt = createdAt;
    this.accountNumbers = [...accountNumbers];
  }

  updateContactInfo({ fullName, email, phone, address }) {
    this.fullName = fullName;
    this.email = email;
    this.phone = phone;
    this.address = address;
  }

  addAccountNumber(accountNumber) {
    if (!this.accountNumbers.includes(accountNumber)) {
      this.accountNumbers.push(accountNumber);
    }
  }

  toJSON() {
    return {
      customerId: this.customerId,
      fullName: this.fullName,
      email: this.email,
      phone: this.phone,
      address: this.address,
      createdAt: this.createdAt,
      accountNumbers: [...this.accountNumbers],
    };
  }
}

class BankSystem {
  constructor() {
    this.customers = new Map();
    this.accounts = new Map();
    this.nextCustomerSeq = 1001;
    this.nextAccountSeq = 100001;
    this.nextTransactionSeq = 1;
  }

  validateCustomerFields({ fullName, email, phone, address }, excludeCustomerId = null) {
    const cleanName = String(fullName ?? '').trim();
    const cleanEmail = String(email ?? '').trim();
    const cleanPhone = String(phone ?? '').trim();
    const cleanAddress = String(address ?? '').trim();

    if (cleanName.length < 2) {
      throw new Error('Full name must be at least 2 characters.');
    }
    if (!isValidEmail(cleanEmail)) {
      throw new Error('Please enter a valid email address.');
    }
    if (!isValidPhone(cleanPhone)) {
      throw new Error('Phone number must contain 7 to 15 digits.');
    }
    if (!cleanAddress) {
      throw new Error('Street address cannot be empty.');
    }

    const lowerEmail = cleanEmail.toLowerCase();
    for (const cust of this.customers.values()) {
      if (cust.customerId !== excludeCustomerId && cust.email.toLowerCase() === lowerEmail) {
        throw new Error(`A customer with email '${cleanEmail}' already exists.`);
      }
    }

    return {
      fullName: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      address: cleanAddress,
    };
  }

  createCustomer(fields, timestamp = new Date().toISOString()) {
    const clean = this.validateCustomerFields(fields);
    const customerId = `CUST-${this.nextCustomerSeq++}`;
    const customer = new Customer({
      customerId,
      ...clean,
      createdAt: timestamp,
    });
    this.customers.set(customerId, customer);
    return customer;
  }

  updateCustomer(customerId, fields) {
    const cust = this.requireCustomer(customerId);
    const clean = this.validateCustomerFields(fields, cust.customerId);
    cust.updateContactInfo(clean);
    return cust;
  }

  openAccount(customerId, type, initialDepositCents = 0, note = '', timestamp = new Date().toISOString()) {
    const cust = this.requireCustomer(customerId);
    if (!Object.values(AccountType).includes(type)) {
      throw new Error(`Unsupported account type: ${type}`);
    }
    if (!Number.isSafeInteger(initialDepositCents) || initialDepositCents < 0) {
      throw new Error('Initial deposit must be $0.00 or greater.');
    }

    const accountNumber = `ACC-${this.nextAccountSeq++}`;
    const account = new Account({
      accountNumber,
      customerId: cust.customerId,
      type,
      balanceCents: 0,
      status: AccountStatus.ACTIVE,
      createdAt: timestamp,
    });

    if (initialDepositCents > 0) {
      account.deposit(
        initialDepositCents,
        this.generateTransactionId(),
        String(note ?? '').trim() || 'Opening deposit',
        timestamp
      );
    }

    this.accounts.set(accountNumber, account);
    cust.addAccountNumber(accountNumber);
    return account;
  }

  setAccountStatus(accountNumber, newStatus) {
    const account = this.requireAccount(accountNumber);
    account.setStatus(newStatus);
    return account;
  }

  deposit(accountNumber, amountCents, note = '', timestamp = new Date().toISOString()) {
    const account = this.requireAccount(accountNumber);
    return account.deposit(
      amountCents,
      this.generateTransactionId(),
      String(note ?? '').trim(),
      timestamp
    );
  }

  withdraw(accountNumber, amountCents, note = '', timestamp = new Date().toISOString()) {
    const account = this.requireAccount(accountNumber);
    return account.withdraw(
      amountCents,
      this.generateTransactionId(),
      String(note ?? '').trim(),
      timestamp
    );
  }

  transferFunds(
    fromAccountNumber,
    toAccountNumber,
    amountCents,
    note = '',
    timestamp = new Date().toISOString()
  ) {
    if (fromAccountNumber === toAccountNumber) {
      throw new Error('Source and destination accounts must be different.');
    }
    const fromAcc = this.requireAccount(fromAccountNumber);
    const toAcc = this.requireAccount(toAccountNumber);

    fromAcc.ensureActive();
    toAcc.ensureActive();
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new Error('Transfer amount must be greater than $0.00.');
    }
    if (amountCents > fromAcc.balanceCents) {
      throw new Error(
        `Insufficient funds in ${fromAcc.accountNumber} (Available: ${formatCurrency(fromAcc.balanceCents)}).`
      );
    }

    const cleanNote = String(note ?? '').trim();
    const outTx = fromAcc.applyTransferOut(
      amountCents,
      toAcc.accountNumber,
      this.generateTransactionId(),
      cleanNote,
      timestamp
    );
    const inTx = toAcc.applyTransferIn(
      amountCents,
      fromAcc.accountNumber,
      this.generateTransactionId(),
      cleanNote,
      timestamp
    );
    return { outTx, inTx };
  }

  requireCustomer(customerId) {
    const cust = this.customers.get(customerId);
    if (!cust) throw new Error(`Customer not found: ${customerId}`);
    return cust;
  }

  requireAccount(accountNumber) {
    const acc = this.accounts.get(accountNumber);
    if (!acc) throw new Error(`Account not found: ${accountNumber}`);
    return acc;
  }

  getCustomerTotalBalanceCents(customerId) {
    const cust = this.requireCustomer(customerId);
    return cust.accountNumbers.reduce((sum, num) => sum + this.requireAccount(num).balanceCents, 0);
  }

  getAllTransactions() {
    const all = [];
    for (const acc of this.accounts.values()) {
      all.push(...acc.transactions);
    }
    all.sort((a, b) => {
      if (a.timestamp !== b.timestamp) return b.timestamp.localeCompare(a.timestamp);
      return b.transactionId.localeCompare(a.transactionId);
    });
    return all;
  }

  findTransactionById(transactionId) {
    for (const acc of this.accounts.values()) {
      const found = acc.transactions.find((t) => t.transactionId === transactionId);
      if (found) return found;
    }
    return null;
  }

  generateTransactionId() {
    return `TXN-${String(this.nextTransactionSeq++).padStart(6, '0')}`;
  }

  toJSON() {
    return {
      version: 1,
      nextCustomerSeq: this.nextCustomerSeq,
      nextAccountSeq: this.nextAccountSeq,
      nextTransactionSeq: this.nextTransactionSeq,
      customers: [...this.customers.values()].map((c) => c.toJSON()),
      accounts: [...this.accounts.values()].map((a) => a.toJSON()),
    };
  }

  static fromJSON(payload) {
    const bank = new BankSystem();
    bank.nextCustomerSeq = payload.nextCustomerSeq || 1001;
    bank.nextAccountSeq = payload.nextAccountSeq || 100001;
    bank.nextTransactionSeq = payload.nextTransactionSeq || 1;
    for (const c of payload.customers || []) {
      const cust = new Customer(c);
      bank.customers.set(cust.customerId, cust);
    }
    for (const a of payload.accounts || []) {
      const acc = new Account(a);
      bank.accounts.set(acc.accountNumber, acc);
    }
    return bank;
  }

  static createDemo() {
    const bank = new BankSystem();
    const now = Date.now();
    const minsAgo = (m) => new Date(now - m * 60_000).toISOString();

    const c1 = bank.createCustomer(
      {
        fullName: 'Aarav Sharma',
        email: 'aarav.sharma@example.com',
        phone: '+91-9876543210',
        address: '42 MG Road, Bengaluru, KA',
      },
      minsAgo(180)
    );
    const c2 = bank.createCustomer(
      {
        fullName: 'Priya Nair',
        email: 'priya.nair@example.com',
        phone: '+91-9123456780',
        address: '18 Park Street, Chennai, TN',
      },
      minsAgo(150)
    );
    const c3 = bank.createCustomer(
      {
        fullName: 'Kavin Gowtham',
        email: 'kavin.gowtham@example.com',
        phone: '+91-9001122334',
        address: '7 Anna Salai, Coimbatore, TN',
      },
      minsAgo(120)
    );

    const a1 = bank.openAccount(c1.customerId, AccountType.CHECKING, 250_000, 'Checking opening', minsAgo(110));
    const a2 = bank.openAccount(c1.customerId, AccountType.SAVINGS, 640_000, 'Reserve savings', minsAgo(100));
    const a3 = bank.openAccount(c2.customerId, AccountType.CHECKING, 185_000, 'Salary account opening', minsAgo(90));
    const a4 = bank.openAccount(c3.customerId, AccountType.BUSINESS, 420_000, 'Operating capital', minsAgo(80));

    bank.deposit(a1.accountNumber, 45_000, 'Client retainer payout', minsAgo(65));
    bank.withdraw(a1.accountNumber, 12_500, 'Cloud hosting bill', minsAgo(50));
    bank.transferFunds(a1.accountNumber, a3.accountNumber, 35_000, 'Design sprint split', minsAgo(35));
    bank.transferFunds(a4.accountNumber, a1.accountNumber, 75_000, 'Invoice #204 settlement', minsAgo(20));
    bank.withdraw(a2.accountNumber, 20_000, 'Quarterly transfer reserve', minsAgo(10));

    return bank;
  }
}

/* ---------------- Browser UI Controller ---------------- */
if (typeof document !== 'undefined') {
  const bankState = {
    bank: loadOrSeedBank(),
    selectedCustomerId: null,
    selectedAccountNumber: null,
  };

  function loadOrSeedBank() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.customers) && parsed.customers.length > 0) {
          return BankSystem.fromJSON(parsed);
        }
      }
    } catch (_) {
      // Fall back to demo data if storage is unavailable or corrupted.
    }
    const demo = BankSystem.createDemo();
    saveBank(demo);
    return demo;
  }

  function saveBank(bank = bankState.bank) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bank.toJSON()));
    } catch (_) {
      // Ignore storage quota issues.
    }
  }

  const els = {
    statusBanner: document.getElementById('status-banner'),
    kpiTotalBalance: document.getElementById('kpi-total-balance'),
    kpiActiveAccounts: document.getElementById('kpi-active-accounts'),
    kpiCustomersCount: document.getElementById('kpi-customers-count'),
    kpiAccountsCount: document.getElementById('kpi-accounts-count'),
    kpiFrozenCount: document.getElementById('kpi-frozen-count'),
    kpiTransactionsCount: document.getElementById('kpi-transactions-count'),

    depForm: document.getElementById('deposit-form'),
    depAccount: document.getElementById('dep-account'),
    depAmount: document.getElementById('dep-amount'),
    depNote: document.getElementById('dep-note'),
    depPreview: document.getElementById('dep-preview'),
    depSubmitBtn: document.getElementById('dep-submit-btn'),

    wdForm: document.getElementById('withdraw-form'),
    wdAccount: document.getElementById('wd-account'),
    wdAmount: document.getElementById('wd-amount'),
    wdNote: document.getElementById('wd-note'),
    wdPreview: document.getElementById('wd-preview'),
    wdSubmitBtn: document.getElementById('wd-submit-btn'),

    trForm: document.getElementById('transfer-form'),
    trFrom: document.getElementById('tr-from'),
    trTo: document.getElementById('tr-to'),
    trAmount: document.getElementById('tr-amount'),
    trNote: document.getElementById('tr-note'),
    trPreview: document.getElementById('tr-preview'),
    trSubmitBtn: document.getElementById('tr-submit-btn'),

    custForm: document.getElementById('customer-form'),
    custName: document.getElementById('cust-name'),
    custEmail: document.getElementById('cust-email'),
    custPhone: document.getElementById('cust-phone'),
    custAddress: document.getElementById('cust-address'),

    accForm: document.getElementById('account-form'),
    accCustomer: document.getElementById('acc-customer'),
    accInitial: document.getElementById('acc-initial'),
    accNote: document.getElementById('acc-note'),

    inspectorCustomerSelect: document.getElementById('inspector-customer-select'),
    inspectorAccountSelect: document.getElementById('inspector-account-select'),
    customerSummaryBox: document.getElementById('customer-summary-box'),
    customerAccountsList: document.getElementById('customer-accounts-list'),
    btnEditCustomer: document.getElementById('btn-edit-customer'),

    filterAccount: document.getElementById('filter-account'),
    filterType: document.getElementById('filter-type'),
    filterLimit: document.getElementById('filter-limit'),
    filterSearch: document.getElementById('filter-search'),
    ledgerTbody: document.getElementById('ledger-tbody'),
    ledgerEmpty: document.getElementById('ledger-empty'),

    btnExportJson: document.getElementById('btn-export-json'),
    btnExportCsv: document.getElementById('btn-export-csv'),
    btnResetDemo: document.getElementById('btn-reset-demo'),

    editDialog: document.getElementById('edit-customer-dialog'),
    editForm: document.getElementById('edit-customer-form'),
    editCustId: document.getElementById('edit-cust-id'),
    editCustName: document.getElementById('edit-cust-name'),
    editCustEmail: document.getElementById('edit-cust-email'),
    editCustPhone: document.getElementById('edit-cust-phone'),
    editCustAddress: document.getElementById('edit-cust-address'),
    editCustomerError: document.getElementById('edit-customer-error'),
    btnCancelEdit: document.getElementById('btn-cancel-edit'),

    txDetailDialog: document.getElementById('tx-detail-dialog'),
    txDetailList: document.getElementById('tx-detail-list'),
    btnCopyReceipt: document.getElementById('btn-copy-receipt'),

    confirmResetDialog: document.getElementById('confirm-reset-dialog'),
  };

  let lastReceiptText = '';

  function showStatus(message, kind = 'info') {
    els.statusBanner.textContent = message;
    els.statusBanner.className = `status-banner is-${kind}`;
    els.statusBanner.hidden = false;
  }

  function setFieldError(input, errorId, message) {
    const errEl = document.getElementById(errorId);
    if (!errEl) return;
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      errEl.textContent = message;
      errEl.hidden = false;
    } else {
      input.removeAttribute('aria-invalid');
      errEl.textContent = '';
      errEl.hidden = true;
    }
  }

  function setupBlurAndInputClear(input, errorId, validator) {
    let edited = false;
    input.addEventListener('input', () => {
      edited = true;
      setFieldError(input, errorId, '');
    });
    input.addEventListener('blur', () => {
      if (!edited) return;
      const err = validator(input.value);
      setFieldError(input, errorId, err);
    });
  }

  function setupTabGroup(tablistSelector) {
    const tablist = document.querySelector(tablistSelector);
    if (!tablist) return;
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach((t) => {
          const active = t === tab;
          t.classList.toggle('is-active', active);
          t.setAttribute('aria-selected', active ? 'true' : 'false');
          const panel = document.getElementById(t.getAttribute('aria-controls'));
          if (panel) panel.hidden = !active;
        });
      });
    });
  }

  function syncSelections() {
    const customers = [...bankState.bank.customers.values()];
    if (!bankState.selectedCustomerId || !bankState.bank.customers.has(bankState.selectedCustomerId)) {
      bankState.selectedCustomerId = customers[0]?.customerId || null;
    }
    const selectedCust = bankState.selectedCustomerId
      ? bankState.bank.customers.get(bankState.selectedCustomerId)
      : null;
    if (
      !bankState.selectedAccountNumber ||
      !bankState.bank.accounts.has(bankState.selectedAccountNumber)
    ) {
      bankState.selectedAccountNumber = selectedCust?.accountNumbers[0] || null;
    }
  }

  function populateSelect(selectEl, items, selectedValue, placeholderText) {
    const prev = selectedValue ?? selectEl.value;
    selectEl.textContent = '';
    if (items.length === 0 && placeholderText) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = placeholderText;
      selectEl.appendChild(opt);
      return;
    }
    for (const item of items) {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = item.label;
      if (item.value === prev) opt.selected = true;
      selectEl.appendChild(opt);
    }
  }

  function renderKpis() {
    const accounts = [...bankState.bank.accounts.values()];
    const totalBalance = accounts.reduce((sum, a) => sum + a.balanceCents, 0);
    const activeCount = accounts.filter((a) => a.status === AccountStatus.ACTIVE).length;
    const frozenCount = accounts.filter((a) => a.status === AccountStatus.FROZEN).length;
    const closedCount = accounts.filter((a) => a.status === AccountStatus.CLOSED).length;
    const totalTx = accounts.reduce((sum, a) => sum + a.transactions.length, 0);

    els.kpiTotalBalance.textContent = formatCurrency(totalBalance);
    els.kpiActiveAccounts.textContent = `${activeCount} active ${activeCount === 1 ? 'account' : 'accounts'}`;
    els.kpiCustomersCount.textContent = String(bankState.bank.customers.size);
    els.kpiAccountsCount.textContent = String(accounts.length);
    els.kpiFrozenCount.textContent = `${frozenCount} frozen / ${closedCount} closed`;
    els.kpiTransactionsCount.textContent = String(totalTx);
  }

  function renderDropdowns() {
    const customerItems = [...bankState.bank.customers.values()].map((c) => ({
      value: c.customerId,
      label: `${c.fullName} (${c.customerId})`,
    }));

    const accountItems = [...bankState.bank.accounts.values()].map((a) => {
      const owner = bankState.bank.customers.get(a.customerId);
      const ownerName = owner ? owner.fullName : a.customerId;
      return {
        value: a.accountNumber,
        label: `${a.accountNumber} • ${ownerName} (${a.type}, ${formatCurrency(a.balanceCents)}${
          a.status !== AccountStatus.ACTIVE ? ` • ${a.status}` : ''
        })`,
      };
    });

    populateSelect(els.depAccount, accountItems, els.depAccount.value, 'No accounts available');
    populateSelect(els.wdAccount, accountItems, els.wdAccount.value, 'No accounts available');
    populateSelect(els.trFrom, accountItems, els.trFrom.value, 'No accounts available');

    const defaultTo =
      els.trTo.value && els.trTo.value !== els.trFrom.value
        ? els.trTo.value
        : accountItems.find((i) => i.value !== els.trFrom.value)?.value || '';
    populateSelect(els.trTo, accountItems, defaultTo, 'No accounts available');

    populateSelect(els.accCustomer, customerItems, els.accCustomer.value, 'Create a customer first');
    populateSelect(
      els.inspectorCustomerSelect,
      customerItems,
      bankState.selectedCustomerId,
      'No customers yet'
    );

    const cust = bankState.selectedCustomerId
      ? bankState.bank.customers.get(bankState.selectedCustomerId)
      : null;
    const custAccItems = (cust?.accountNumbers || []).map((num) => {
      const a = bankState.bank.accounts.get(num);
      return {
        value: num,
        label: `${num} (${a.type} • ${formatCurrency(a.balanceCents)})`,
      };
    });
    populateSelect(
      els.inspectorAccountSelect,
      custAccItems,
      bankState.selectedAccountNumber,
      'No accounts for customer'
    );

    const prevFilter = els.filterAccount.value || 'ALL';
    populateSelect(
      els.filterAccount,
      [{ value: 'ALL', label: 'All Accounts' }, ...accountItems],
      prevFilter
    );
  }

  function updateOperationPreviews() {
    // Deposit preview
    const depAcc = bankState.bank.accounts.get(els.depAccount.value);
    const depCents = parseDollarsToCents(els.depAmount.value);
    if (!depAcc) {
      els.depPreview.textContent = 'Open an account first to accept deposits.';
      els.depSubmitBtn.textContent = 'Deposit Funds';
    } else if (depCents && depCents > 0) {
      els.depPreview.textContent = `Current: ${formatCurrency(depAcc.balanceCents)} → After Deposit: ${formatCurrency(
        depAcc.balanceCents + depCents
      )}`;
      els.depSubmitBtn.textContent = `Deposit ${formatCurrency(depCents)}`;
    } else {
      els.depPreview.textContent = `Selected balance: ${formatCurrency(depAcc.balanceCents)} (${depAcc.status})`;
      els.depSubmitBtn.textContent = 'Deposit Funds';
    }

    // Withdraw preview
    const wdAcc = bankState.bank.accounts.get(els.wdAccount.value);
    const wdCents = parseDollarsToCents(els.wdAmount.value);
    if (!wdAcc) {
      els.wdPreview.textContent = 'Open an account first to withdraw funds.';
      els.wdSubmitBtn.textContent = 'Withdraw Funds';
    } else if (wdCents && wdCents > 0) {
      const after = wdAcc.balanceCents - wdCents;
      els.wdPreview.textContent =
        after >= 0
          ? `Current: ${formatCurrency(wdAcc.balanceCents)} → After Withdrawal: ${formatCurrency(after)}`
          : `Insufficient funds — available balance is ${formatCurrency(wdAcc.balanceCents)}.`;
      els.wdSubmitBtn.textContent = `Withdraw ${formatCurrency(wdCents)}`;
    } else {
      els.wdPreview.textContent = `Available balance: ${formatCurrency(wdAcc.balanceCents)} (${wdAcc.status})`;
      els.wdSubmitBtn.textContent = 'Withdraw Funds';
    }

    // Transfer preview
    const fromAcc = bankState.bank.accounts.get(els.trFrom.value);
    const toAcc = bankState.bank.accounts.get(els.trTo.value);
    const trCents = parseDollarsToCents(els.trAmount.value);
    if (!fromAcc || !toAcc) {
      els.trPreview.textContent = 'Select source and destination accounts.';
      els.trSubmitBtn.textContent = 'Transfer Funds';
    } else if (fromAcc.accountNumber === toAcc.accountNumber) {
      els.trPreview.textContent = 'Source and destination accounts must be different.';
      els.trSubmitBtn.textContent = 'Transfer Funds';
    } else if (trCents && trCents > 0) {
      if (trCents > fromAcc.balanceCents) {
        els.trPreview.textContent = `Insufficient funds in ${fromAcc.accountNumber} (${formatCurrency(
          fromAcc.balanceCents
        )} available).`;
      } else {
        els.trPreview.textContent = `${fromAcc.accountNumber}: ${formatCurrency(
          fromAcc.balanceCents - trCents
        )} | ${toAcc.accountNumber}: ${formatCurrency(toAcc.balanceCents + trCents)}`;
      }
      els.trSubmitBtn.textContent = `Transfer ${formatCurrency(trCents)}`;
    } else {
      els.trPreview.textContent = `From ${fromAcc.accountNumber} (${formatCurrency(
        fromAcc.balanceCents
      )}) → To ${toAcc.accountNumber} (${formatCurrency(toAcc.balanceCents)})`;
      els.trSubmitBtn.textContent = 'Transfer Funds';
    }
  }

  function renderInspector() {
    els.customerSummaryBox.textContent = '';
    els.customerAccountsList.textContent = '';

    if (!bankState.selectedCustomerId) {
      const msg = document.createElement('p');
      msg.className = 'empty-state';
      msg.textContent = 'No customers registered yet. Create a customer profile to get started.';
      els.customerSummaryBox.appendChild(msg);
      els.btnEditCustomer.disabled = true;
      return;
    }

    els.btnEditCustomer.disabled = false;
    const cust = bankState.bank.requireCustomer(bankState.selectedCustomerId);
    const combinedBalance = bankState.bank.getCustomerTotalBalanceCents(cust.customerId);

    const items = [
      ['Customer ID', cust.customerId],
      ['Full Name', cust.fullName],
      ['Email', cust.email],
      ['Phone', cust.phone],
      ['Address', cust.address],
      ['Combined Balance', formatCurrency(combinedBalance)],
    ];

    for (const [label, val] of items) {
      const wrap = document.createElement('div');
      wrap.className = 'summary-item';
      const lbl = document.createElement('span');
      lbl.className = 'summary-label';
      lbl.textContent = label;
      const v = document.createElement('span');
      v.className = 'summary-val';
      v.textContent = val;
      wrap.append(lbl, v);
      els.customerSummaryBox.appendChild(wrap);
    }

    if (cust.accountNumbers.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'This customer has no bank accounts yet. Use "Open Account" to create one.';
      els.customerAccountsList.appendChild(empty);
      return;
    }

    for (const accNum of cust.accountNumbers) {
      const acc = bankState.bank.requireAccount(accNum);
      const card = document.createElement('article');
      card.className = `account-card${acc.accountNumber === bankState.selectedAccountNumber ? ' is-selected' : ''}`;

      const top = document.createElement('div');
      top.className = 'account-card-top';
      const numEl = document.createElement('span');
      numEl.className = 'account-num';
      numEl.textContent = acc.accountNumber;

      const badges = document.createElement('div');
      const typePill = document.createElement('span');
      typePill.className = 'pill pill-type';
      typePill.textContent = acc.type;
      const statusPill = document.createElement('span');
      statusPill.className = `pill pill-${acc.status.toLowerCase()}`;
      statusPill.textContent = acc.status;
      badges.style.display = 'flex';
      badges.style.gap = '6px';
      badges.append(typePill, statusPill);
      top.append(numEl, badges);

      const balEl = document.createElement('div');
      balEl.className = 'account-balance';
      balEl.textContent = formatCurrency(acc.balanceCents);

      const metaEl = document.createElement('div');
      metaEl.className = 'account-meta';
      metaEl.textContent = `${acc.transactions.length} transactions • Opened ${formatTimestamp(acc.createdAt)}`;

      const actions = document.createElement('div');
      actions.className = 'account-actions';

      const filterBtn = document.createElement('button');
      filterBtn.type = 'button';
      filterBtn.className = 'btn btn-sm btn-secondary';
      filterBtn.textContent = 'View Ledger';
      filterBtn.addEventListener('click', () => {
        bankState.selectedAccountNumber = acc.accountNumber;
        els.filterAccount.value = acc.accountNumber;
        renderAll();
      });
      actions.appendChild(filterBtn);

      if (acc.status === AccountStatus.ACTIVE) {
        const freezeBtn = document.createElement('button');
        freezeBtn.type = 'button';
        freezeBtn.className = 'btn btn-sm btn-secondary';
        freezeBtn.textContent = 'Freeze';
        freezeBtn.addEventListener('click', () => handleStatusChange(acc.accountNumber, AccountStatus.FROZEN));
        actions.appendChild(freezeBtn);

        if (acc.balanceCents === 0) {
          const closeBtn = document.createElement('button');
          closeBtn.type = 'button';
          closeBtn.className = 'btn btn-sm btn-danger-ghost';
          closeBtn.textContent = 'Close';
          closeBtn.addEventListener('click', () => handleStatusChange(acc.accountNumber, AccountStatus.CLOSED));
          actions.appendChild(closeBtn);
        }
      } else if (acc.status === AccountStatus.FROZEN) {
        const unfreezeBtn = document.createElement('button');
        unfreezeBtn.type = 'button';
        unfreezeBtn.className = 'btn btn-sm btn-secondary';
        unfreezeBtn.textContent = 'Unfreeze';
        unfreezeBtn.addEventListener('click', () => handleStatusChange(acc.accountNumber, AccountStatus.ACTIVE));
        actions.appendChild(unfreezeBtn);
      }

      card.append(top, balEl, metaEl, actions);
      els.customerAccountsList.appendChild(card);
    }
  }

  function renderLedger() {
    const accountFilter = els.filterAccount.value || 'ALL';
    const typeFilter = els.filterType.value || 'ALL';
    const limit = Number.parseInt(els.filterLimit.value, 10) || 0;
    const query = els.filterSearch.value.trim().toLowerCase();

    let txs = bankState.bank.getAllTransactions();
    if (accountFilter !== 'ALL') {
      txs = txs.filter((t) => t.accountNumber === accountFilter);
    }
    if (typeFilter !== 'ALL') {
      txs = txs.filter((t) => t.type === typeFilter);
    }
    if (query) {
      txs = txs.filter(
        (t) =>
          t.transactionId.toLowerCase().includes(query) ||
          t.accountNumber.toLowerCase().includes(query) ||
          t.counterpartyAccount.toLowerCase().includes(query) ||
          t.description.toLowerCase().includes(query)
      );
    }
    if (limit > 0) {
      txs = txs.slice(0, limit);
    }

    els.ledgerTbody.textContent = '';
    els.ledgerEmpty.hidden = txs.length > 0;

    for (const tx of txs) {
      const tr = document.createElement('tr');
      tr.addEventListener('click', () => openTransactionReceipt(tx.transactionId));

      const th = document.createElement('th');
      th.scope = 'row';
      const idBtn = document.createElement('button');
      idBtn.type = 'button';
      idBtn.className = 'tx-row-btn';
      idBtn.textContent = tx.transactionId;
      idBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openTransactionReceipt(tx.transactionId);
      });
      th.appendChild(idBtn);

      const tdAcc = document.createElement('td');
      tdAcc.textContent = tx.accountNumber;

      const tdType = document.createElement('td');
      tdType.textContent = tx.type.replace('_', ' ');

      const tdAmt = document.createElement('td');
      tdAmt.className = tx.isCredit() ? 'amount-pos' : 'amount-neg';
      tdAmt.textContent = `${tx.isCredit() ? '+' : '-'}${formatCurrency(tx.amountCents)}`;

      const tdBal = document.createElement('td');
      tdBal.className = 'num-cell';
      tdBal.textContent = formatCurrency(tx.balanceAfterCents);

      const tdDesc = document.createElement('td');
      tdDesc.textContent = tx.counterpartyAccount
        ? `${tx.description} (${tx.counterpartyAccount})`
        : tx.description;

      const tdTime = document.createElement('td');
      tdTime.className = 'num-cell';
      tdTime.textContent = formatTimestamp(tx.timestamp);

      tr.append(th, tdAcc, tdType, tdAmt, tdBal, tdDesc, tdTime);
      els.ledgerTbody.appendChild(tr);
    }
  }

  function renderAll() {
    syncSelections();
    renderKpis();
    renderDropdowns();
    updateOperationPreviews();
    renderInspector();
    renderLedger();
  }

  function handleStatusChange(accountNumber, newStatus) {
    try {
      bankState.bank.setAccountStatus(accountNumber, newStatus);
      saveBank();
      renderAll();
      showStatus(`Account ${accountNumber} is now ${newStatus}.`, 'info');
    } catch (err) {
      showStatus(err.message, 'error');
    }
  }

  function openTransactionReceipt(transactionId) {
    const tx = bankState.bank.findTransactionById(transactionId);
    if (!tx) return;
    const acc = bankState.bank.accounts.get(tx.accountNumber);
    const owner = acc ? bankState.bank.customers.get(acc.customerId) : null;

    const rows = [
      ['Transaction ID', tx.transactionId],
      ['Account Number', tx.accountNumber],
      ['Account Holder', owner ? `${owner.fullName} (${owner.customerId})` : '-'],
      ['Transaction Type', tx.type.replace('_', ' ')],
      ['Amount', `${tx.isCredit() ? '+' : '-'}${formatCurrency(tx.amountCents)}`],
      ['Balance After', formatCurrency(tx.balanceAfterCents)],
      ['Counterparty Account', tx.counterpartyAccount || 'N/A'],
      ['Description', tx.description || '-'],
      ['Timestamp (UTC)', tx.timestamp],
    ];

    els.txDetailList.textContent = '';
    for (const [k, v] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      els.txDetailList.append(dt, dd);
    }
    lastReceiptText = rows.map(([k, v]) => `${k}: ${v}`).join('\n');
    els.txDetailDialog.showModal();
  }

  /* ---------------- Form Wiring ---------------- */
  setupTabGroup('[aria-label="Transaction operation type"]');
  setupTabGroup('[aria-label="Creation mode"]');

  setupBlurAndInputClear(els.depAmount, 'dep-amount-error', (v) => {
    const c = parseDollarsToCents(v);
    return !c || c <= 0 ? 'Enter a valid deposit amount greater than $0.00.' : '';
  });
  setupBlurAndInputClear(els.wdAmount, 'wd-amount-error', (v) => {
    const c = parseDollarsToCents(v);
    return !c || c <= 0 ? 'Enter a valid withdrawal amount greater than $0.00.' : '';
  });
  setupBlurAndInputClear(els.trAmount, 'tr-amount-error', (v) => {
    const c = parseDollarsToCents(v);
    return !c || c <= 0 ? 'Enter a valid transfer amount greater than $0.00.' : '';
  });
  setupBlurAndInputClear(els.custName, 'cust-name-error', (v) =>
    v.trim().length < 2 ? 'Full name must be at least 2 characters.' : ''
  );
  setupBlurAndInputClear(els.custEmail, 'cust-email-error', (v) =>
    !isValidEmail(v) ? 'Please enter a valid email address.' : ''
  );
  setupBlurAndInputClear(els.custPhone, 'cust-phone-error', (v) =>
    !isValidPhone(v) ? 'Phone number must contain 7 to 15 digits.' : ''
  );
  setupBlurAndInputClear(els.custAddress, 'cust-address-error', (v) =>
    !v.trim() ? 'Street address cannot be empty.' : ''
  );
  setupBlurAndInputClear(els.accInitial, 'acc-initial-error', (v) => {
    if (!v.trim()) return '';
    const c = parseDollarsToCents(v);
    return c === null || c < 0 ? 'Enter $0.00 or a valid positive dollar amount.' : '';
  });

  [els.depAccount, els.depAmount, els.wdAccount, els.wdAmount, els.trFrom, els.trTo, els.trAmount].forEach(
    (el) => {
      el.addEventListener('input', updateOperationPreviews);
      el.addEventListener('change', updateOperationPreviews);
    }
  );

  els.depForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const accountNumber = els.depAccount.value;
    const amountCents = parseDollarsToCents(els.depAmount.value);
    if (!accountNumber) {
      setFieldError(els.depAccount, 'dep-account-error', 'Select a target account.');
      els.depAccount.focus();
      return;
    }
    if (!amountCents || amountCents <= 0) {
      setFieldError(els.depAmount, 'dep-amount-error', 'Enter a valid deposit amount greater than $0.00.');
      els.depAmount.focus();
      return;
    }
    try {
      const tx = bankState.bank.deposit(accountNumber, amountCents, els.depNote.value);
      saveBank();
      els.depAmount.value = '';
      els.depNote.value = '';
      bankState.selectedAccountNumber = accountNumber;
      renderAll();
      showStatus(
        `Deposited ${formatCurrency(amountCents)} into ${accountNumber} (${tx.transactionId}). New balance: ${formatCurrency(
          tx.balanceAfterCents
        )}.`,
        'success'
      );
    } catch (err) {
      showStatus(err.message, 'error');
    }
  });

  els.wdForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const accountNumber = els.wdAccount.value;
    const amountCents = parseDollarsToCents(els.wdAmount.value);
    if (!accountNumber) {
      setFieldError(els.wdAccount, 'wd-account-error', 'Select a source account.');
      els.wdAccount.focus();
      return;
    }
    if (!amountCents || amountCents <= 0) {
      setFieldError(els.wdAmount, 'wd-amount-error', 'Enter a valid withdrawal amount greater than $0.00.');
      els.wdAmount.focus();
      return;
    }
    try {
      const tx = bankState.bank.withdraw(accountNumber, amountCents, els.wdNote.value);
      saveBank();
      els.wdAmount.value = '';
      els.wdNote.value = '';
      bankState.selectedAccountNumber = accountNumber;
      renderAll();
      showStatus(
        `Withdrew ${formatCurrency(amountCents)} from ${accountNumber} (${tx.transactionId}). New balance: ${formatCurrency(
          tx.balanceAfterCents
        )}.`,
        'success'
      );
    } catch (err) {
      setFieldError(els.wdAmount, 'wd-amount-error', err.message);
      els.wdAmount.focus();
      showStatus(err.message, 'error');
    }
  });

  els.trForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const fromAccount = els.trFrom.value;
    const toAccount = els.trTo.value;
    const amountCents = parseDollarsToCents(els.trAmount.value);

    if (!fromAccount) {
      setFieldError(els.trFrom, 'tr-from-error', 'Select a source account.');
      els.trFrom.focus();
      return;
    }
    if (!toAccount || toAccount === fromAccount) {
      setFieldError(els.trTo, 'tr-to-error', 'Destination account must differ from source account.');
      els.trTo.focus();
      return;
    }
    setFieldError(els.trTo, 'tr-to-error', '');
    if (!amountCents || amountCents <= 0) {
      setFieldError(els.trAmount, 'tr-amount-error', 'Enter a valid transfer amount greater than $0.00.');
      els.trAmount.focus();
      return;
    }
    try {
      const { outTx, inTx } = bankState.bank.transferFunds(
        fromAccount,
        toAccount,
        amountCents,
        els.trNote.value
      );
      saveBank();
      els.trAmount.value = '';
      els.trNote.value = '';
      bankState.selectedAccountNumber = fromAccount;
      renderAll();
      showStatus(
        `Transferred ${formatCurrency(amountCents)} from ${fromAccount} to ${toAccount} (${outTx.transactionId} / ${inTx.transactionId}).`,
        'success'
      );
    } catch (err) {
      setFieldError(els.trAmount, 'tr-amount-error', err.message);
      els.trAmount.focus();
      showStatus(err.message, 'error');
    }
  });

  els.custForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const fields = {
      fullName: els.custName.value,
      email: els.custEmail.value,
      phone: els.custPhone.value,
      address: els.custAddress.value,
    };

    if (fields.fullName.trim().length < 2) {
      setFieldError(els.custName, 'cust-name-error', 'Full name must be at least 2 characters.');
      els.custName.focus();
      return;
    }
    if (!isValidEmail(fields.email)) {
      setFieldError(els.custEmail, 'cust-email-error', 'Please enter a valid email address.');
      els.custEmail.focus();
      return;
    }
    if (!isValidPhone(fields.phone)) {
      setFieldError(els.custPhone, 'cust-phone-error', 'Phone number must contain 7 to 15 digits.');
      els.custPhone.focus();
      return;
    }
    if (!fields.address.trim()) {
      setFieldError(els.custAddress, 'cust-address-error', 'Street address cannot be empty.');
      els.custAddress.focus();
      return;
    }

    try {
      const cust = bankState.bank.createCustomer(fields);
      saveBank();
      bankState.selectedCustomerId = cust.customerId;
      bankState.selectedAccountNumber = null;
      els.custForm.reset();
      renderAll();
      els.accCustomer.value = cust.customerId;
      showStatus(`Customer ${cust.fullName} (${cust.customerId}) created.`, 'success');
    } catch (err) {
      setFieldError(els.custEmail, 'cust-email-error', err.message);
      els.custEmail.focus();
      showStatus(err.message, 'error');
    }
  });

  els.accForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const customerId = els.accCustomer.value;
    const typeRadio = els.accForm.querySelector('input[name="accountType"]:checked');
    const accountType = typeRadio ? typeRadio.value : AccountType.CHECKING;
    const rawInit = els.accInitial.value.trim();
    const initialCents = rawInit === '' ? 0 : parseDollarsToCents(rawInit);

    if (!customerId) {
      setFieldError(els.accCustomer, 'acc-customer-error', 'Select a customer.');
      els.accCustomer.focus();
      return;
    }
    if (initialCents === null || initialCents < 0) {
      setFieldError(els.accInitial, 'acc-initial-error', 'Enter $0.00 or a valid positive dollar amount.');
      els.accInitial.focus();
      return;
    }

    try {
      const acc = bankState.bank.openAccount(customerId, accountType, initialCents, els.accNote.value);
      saveBank();
      bankState.selectedCustomerId = customerId;
      bankState.selectedAccountNumber = acc.accountNumber;
      els.accInitial.value = '0.00';
      els.accNote.value = '';
      renderAll();
      showStatus(
        `Opened ${acc.type} account ${acc.accountNumber} with balance ${formatCurrency(acc.balanceCents)}.`,
        'success'
      );
    } catch (err) {
      showStatus(err.message, 'error');
    }
  });

  els.inspectorCustomerSelect.addEventListener('change', () => {
    bankState.selectedCustomerId = els.inspectorCustomerSelect.value;
    const cust = bankState.bank.customers.get(bankState.selectedCustomerId);
    bankState.selectedAccountNumber = cust?.accountNumbers[0] || null;
    renderAll();
  });

  els.inspectorAccountSelect.addEventListener('change', () => {
    bankState.selectedAccountNumber = els.inspectorAccountSelect.value || null;
    renderInspector();
  });

  [els.filterAccount, els.filterType, els.filterLimit].forEach((el) => {
    el.addEventListener('change', renderLedger);
  });
  els.filterSearch.addEventListener('input', renderLedger);

  /* ---------------- Dialogs & Exports ---------------- */
  els.btnEditCustomer.addEventListener('click', () => {
    if (!bankState.selectedCustomerId) return;
    const cust = bankState.bank.requireCustomer(bankState.selectedCustomerId);
    els.editCustId.value = cust.customerId;
    els.editCustName.value = cust.fullName;
    els.editCustEmail.value = cust.email;
    els.editCustPhone.value = cust.phone;
    els.editCustAddress.value = cust.address;
    els.editCustomerError.hidden = true;
    els.editDialog.showModal();
  });

  els.btnCancelEdit.addEventListener('click', () => {
    els.editDialog.close('cancel');
  });

  els.editForm.addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      const updated = bankState.bank.updateCustomer(els.editCustId.value, {
        fullName: els.editCustName.value,
        email: els.editCustEmail.value,
        phone: els.editCustPhone.value,
        address: els.editCustAddress.value,
      });
      saveBank();
      els.editDialog.close('save');
      renderAll();
      showStatus(`Updated profile for ${updated.fullName} (${updated.customerId}).`, 'success');
    } catch (err) {
      els.editCustomerError.textContent = err.message;
      els.editCustomerError.hidden = false;
    }
  });

  els.btnCopyReceipt.addEventListener('click', async () => {
    if (!lastReceiptText) return;
    try {
      await navigator.clipboard.writeText(lastReceiptText);
      showStatus('Transaction receipt copied to clipboard.', 'info');
    } catch (_) {
      showStatus('Copy failed — please copy directly from the receipt dialog.', 'error');
    }
  });

  els.btnResetDemo.addEventListener('click', () => {
    els.confirmResetDialog.showModal();
  });

  els.confirmResetDialog.addEventListener('close', () => {
    const val = els.confirmResetDialog.returnValue;
    els.confirmResetDialog.returnValue = '';
    if (val === 'confirm') {
      bankState.bank = BankSystem.createDemo();
      bankState.selectedCustomerId = null;
      bankState.selectedAccountNumber = null;
      saveBank();
      renderAll();
      showStatus('Demo banking records restored.', 'info');
    }
  });

  [els.editDialog, els.txDetailDialog].forEach((dlg) => {
    dlg.addEventListener('close', () => {
      dlg.returnValue = '';
    });
  });

  // Fallback for browsers without <dialog closedby="any"> (e.g. Safari)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  els.btnExportJson.addEventListener('click', () => {
    downloadFile(
      'banking-ledger.json',
      JSON.stringify(bankState.bank.toJSON(), null, 2),
      'application/json'
    );
    showStatus('Exported full banking state as banking-ledger.json.', 'info');
  });

  els.btnExportCsv.addEventListener('click', () => {
    const header = [
      'TransactionID',
      'AccountNumber',
      'Type',
      'Amount',
      'BalanceAfter',
      'Counterparty',
      'Description',
      'TimestampUTC',
    ];
    const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const rows = bankState.bank.getAllTransactions().map((t) =>
      [
        t.transactionId,
        t.accountNumber,
        t.type,
        formatCurrency(t.amountCents),
        formatCurrency(t.balanceAfterCents),
        t.counterpartyAccount,
        t.description,
        t.timestamp,
      ]
        .map(esc)
        .join(',')
    );
    downloadFile('transactions.csv', [header.join(','), ...rows].join('\n'), 'text/csv');
    showStatus('Exported transaction history as transactions.csv.', 'info');
  });

  renderAll();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    AccountType,
    AccountStatus,
    TransactionType,
    formatCurrency,
    parseDollarsToCents,
    isValidEmail,
    isValidPhone,
    Transaction,
    Account,
    Customer,
    BankSystem,
  };
}
