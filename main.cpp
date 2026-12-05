#include <algorithm>
#include <cctype>
#include <cstdint>
#include <ctime>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

namespace banking {

enum class AccountType {
    Checking,
    Savings,
    Business
};

enum class AccountStatus {
    Active,
    Frozen,
    Closed
};

enum class TransactionType {
    Deposit,
    Withdrawal,
    TransferOut,
    TransferIn
};

inline std::string currentUtcTimestamp() {
    std::time_t now = std::time(nullptr);
    std::tm utcTm{};
#ifdef _MSC_VER
    gmtime_s(&utcTm, &now);
#else
    std::tm* tmp = std::gmtime(&now);
    if (tmp != nullptr) {
        utcTm = *tmp;
    }
#endif
    std::ostringstream oss;
    oss << std::put_time(&utcTm, "%Y-%m-%dT%H:%M:%SZ");
    return oss.str();
}

inline std::string trim(const std::string& input) {
    std::size_t start = 0;
    while (start < input.size() && std::isspace(static_cast<unsigned char>(input[start]))) {
        ++start;
    }
    std::size_t end = input.size();
    while (end > start && std::isspace(static_cast<unsigned char>(input[end - 1]))) {
        --end;
    }
    return input.substr(start, end - start);
}

inline std::string toLower(const std::string& input) {
    std::string out = input;
    std::transform(out.begin(), out.end(), out.begin(), [](unsigned char ch) {
        return static_cast<char>(std::tolower(ch));
    });
    return out;
}

inline std::string sanitizeField(const std::string& input) {
    std::string cleaned = trim(input);
    for (char& ch : cleaned) {
        if (ch == '|' || ch == '\n' || ch == '\r') {
            ch = ' ';
        }
    }
    return cleaned;
}

inline std::string formatCurrency(std::int64_t cents) {
    bool negative = cents < 0;
    std::uint64_t absCents = negative
        ? static_cast<std::uint64_t>(-(cents + 1)) + 1ULL
        : static_cast<std::uint64_t>(cents);
    std::uint64_t dollars = absCents / 100ULL;
    std::uint64_t remCents = absCents % 100ULL;

    std::string dollarStr = std::to_string(dollars);
    std::string grouped;
    int count = 0;
    for (auto it = dollarStr.rbegin(); it != dollarStr.rend(); ++it) {
        if (count > 0 && count % 3 == 0) {
            grouped.push_back(',');
        }
        grouped.push_back(*it);
        ++count;
    }
    std::reverse(grouped.begin(), grouped.end());

    std::ostringstream oss;
    if (negative) {
        oss << '-';
    }
    oss << '$' << grouped << '.' << std::setw(2) << std::setfill('0') << remCents;
    return oss.str();
}

inline bool parseDollarsToCents(const std::string& raw, std::int64_t& outCents) {
    std::string s = trim(raw);
    if (s.empty()) {
        return false;
    }
    if (s[0] == '$') {
        s = trim(s.substr(1));
    }
    if (s.empty() || s[0] == '-' || s[0] == '+') {
        return false;
    }

    std::size_t dotPos = s.find('.');
    std::string wholePart = (dotPos == std::string::npos) ? s : s.substr(0, dotPos);
    std::string fracPart = (dotPos == std::string::npos) ? "" : s.substr(dotPos + 1);

    if (wholePart.empty() && fracPart.empty()) {
        return false;
    }
    if (fracPart.find('.') != std::string::npos || fracPart.size() > 2) {
        return false;
    }

    for (char ch : wholePart) {
        if (!std::isdigit(static_cast<unsigned char>(ch))) {
            return false;
        }
    }
    for (char ch : fracPart) {
        if (!std::isdigit(static_cast<unsigned char>(ch))) {
            return false;
        }
    }

    std::int64_t dollars = 0;
    if (!wholePart.empty()) {
        try {
            dollars = std::stoll(wholePart);
        } catch (...) {
            return false;
        }
    }
    if (dollars > 1000000000LL) {
        return false;
    }

    while (fracPart.size() < 2) {
        fracPart.push_back('0');
    }
    std::int64_t cents = std::stoll(fracPart);
    outCents = dollars * 100LL + cents;
    return true;
}

inline std::string accountTypeToString(AccountType type) {
    switch (type) {
        case AccountType::Checking: return "CHECKING";
        case AccountType::Savings: return "SAVINGS";
        case AccountType::Business: return "BUSINESS";
    }
    return "CHECKING";
}

inline bool parseAccountType(const std::string& raw, AccountType& outType) {
    std::string lower = toLower(trim(raw));
    if (lower == "checking" || lower == "1") {
        outType = AccountType::Checking;
        return true;
    }
    if (lower == "savings" || lower == "2") {
        outType = AccountType::Savings;
        return true;
    }
    if (lower == "business" || lower == "3") {
        outType = AccountType::Business;
        return true;
    }
    return false;
}

inline std::string accountStatusToString(AccountStatus status) {
    switch (status) {
        case AccountStatus::Active: return "ACTIVE";
        case AccountStatus::Frozen: return "FROZEN";
        case AccountStatus::Closed: return "CLOSED";
    }
    return "ACTIVE";
}

inline bool parseAccountStatus(const std::string& raw, AccountStatus& outStatus) {
    std::string lower = toLower(trim(raw));
    if (lower == "active") {
        outStatus = AccountStatus::Active;
        return true;
    }
    if (lower == "frozen") {
        outStatus = AccountStatus::Frozen;
        return true;
    }
    if (lower == "closed") {
        outStatus = AccountStatus::Closed;
        return true;
    }
    return false;
}

inline std::string transactionTypeToString(TransactionType type) {
    switch (type) {
        case TransactionType::Deposit: return "DEPOSIT";
        case TransactionType::Withdrawal: return "WITHDRAWAL";
        case TransactionType::TransferOut: return "TRANSFER_OUT";
        case TransactionType::TransferIn: return "TRANSFER_IN";
    }
    return "DEPOSIT";
}

inline bool parseTransactionType(const std::string& raw, TransactionType& outType) {
    std::string upper = raw;
    std::transform(upper.begin(), upper.end(), upper.begin(), [](unsigned char ch) {
        return static_cast<char>(std::toupper(ch));
    });
    if (upper == "DEPOSIT") {
        outType = TransactionType::Deposit;
        return true;
    }
    if (upper == "WITHDRAWAL") {
        outType = TransactionType::Withdrawal;
        return true;
    }
    if (upper == "TRANSFER_OUT") {
        outType = TransactionType::TransferOut;
        return true;
    }
    if (upper == "TRANSFER_IN") {
        outType = TransactionType::TransferIn;
        return true;
    }
    return false;
}

inline bool isValidEmail(const std::string& email) {
    std::string cleaned = trim(email);
    std::size_t atPos = cleaned.find('@');
    if (atPos == std::string::npos || atPos == 0 || atPos == cleaned.size() - 1) {
        return false;
    }
    if (cleaned.find('@', atPos + 1) != std::string::npos) {
        return false;
    }
    for (char ch : cleaned) {
        if (std::isspace(static_cast<unsigned char>(ch))) {
            return false;
        }
    }
    std::string domain = cleaned.substr(atPos + 1);
    std::size_t dotPos = domain.find('.');
    return dotPos != std::string::npos && dotPos > 0 && dotPos < domain.size() - 1;
}

inline bool isValidPhone(const std::string& phone) {
    int digits = 0;
    for (char ch : phone) {
        if (std::isdigit(static_cast<unsigned char>(ch))) {
            ++digits;
        } else if (ch != '+' && ch != '-' && ch != ' ' && ch != '(' && ch != ')') {
            return false;
        }
    }
    return digits >= 7 && digits <= 15;
}

class Transaction {
public:
    Transaction() = default;

    Transaction(
        std::string transactionId,
        std::string accountNumber,
        TransactionType type,
        std::int64_t amountCents,
        std::int64_t balanceAfterCents,
        std::string counterpartyAccount,
        std::string description,
        std::string timestamp
    )
        : transactionId_(std::move(transactionId)),
          accountNumber_(std::move(accountNumber)),
          type_(type),
          amountCents_(amountCents),
          balanceAfterCents_(balanceAfterCents),
          counterpartyAccount_(std::move(counterpartyAccount)),
          description_(std::move(description)),
          timestamp_(std::move(timestamp)) {}

    const std::string& getTransactionId() const { return transactionId_; }
    const std::string& getAccountNumber() const { return accountNumber_; }
    TransactionType getType() const { return type_; }
    std::int64_t getAmountCents() const { return amountCents_; }
    std::int64_t getBalanceAfterCents() const { return balanceAfterCents_; }
    const std::string& getCounterpartyAccount() const { return counterpartyAccount_; }
    const std::string& getDescription() const { return description_; }
    const std::string& getTimestamp() const { return timestamp_; }

    std::string formatLine() const {
        std::ostringstream oss;
        oss << "[" << timestamp_ << "] "
            << std::left << std::setw(12) << transactionId_ << " | "
            << std::setw(12) << transactionTypeToString(type_) << " | "
            << std::right << std::setw(13) << formatCurrency(amountCents_) << " | "
            << "Bal: " << std::setw(13) << formatCurrency(balanceAfterCents_);
        if (!counterpartyAccount_.empty()) {
            oss << " | Peer: " << counterpartyAccount_;
        }
        if (!description_.empty()) {
            oss << " | " << description_;
        }
        return oss.str();
    }

    void displayDetails(std::ostream& os) const {
        os << "  Transaction ID   : " << transactionId_ << "\n"
           << "  Account Number   : " << accountNumber_ << "\n"
           << "  Type             : " << transactionTypeToString(type_) << "\n"
           << "  Amount           : " << formatCurrency(amountCents_) << "\n"
           << "  Balance After    : " << formatCurrency(balanceAfterCents_) << "\n"
           << "  Counterparty     : " << (counterpartyAccount_.empty() ? "-" : counterpartyAccount_) << "\n"
           << "  Description      : " << (description_.empty() ? "-" : description_) << "\n"
           << "  Timestamp (UTC)  : " << timestamp_ << "\n";
    }

private:
    std::string transactionId_;
    std::string accountNumber_;
    TransactionType type_{TransactionType::Deposit};
    std::int64_t amountCents_{0};
    std::int64_t balanceAfterCents_{0};
    std::string counterpartyAccount_;
    std::string description_;
    std::string timestamp_;
};

class Account {
public:
    Account() = default;

    Account(
        std::string accountNumber,
        std::string customerId,
        AccountType type,
        std::int64_t initialBalanceCents,
        AccountStatus status,
        std::string createdAt
    )
        : accountNumber_(std::move(accountNumber)),
          customerId_(std::move(customerId)),
          type_(type),
          balanceCents_(initialBalanceCents),
          status_(status),
          createdAt_(std::move(createdAt)) {}

    const std::string& getAccountNumber() const { return accountNumber_; }
    const std::string& getCustomerId() const { return customerId_; }
    AccountType getType() const { return type_; }
    std::int64_t getBalanceCents() const { return balanceCents_; }
    AccountStatus getStatus() const { return status_; }
    const std::string& getCreatedAt() const { return createdAt_; }
    const std::vector<Transaction>& getTransactions() const { return transactions_; }

    void addLoadedTransaction(const Transaction& tx) {
        transactions_.push_back(tx);
    }

    void ensureActive() const {
        if (status_ == AccountStatus::Frozen) {
            throw std::runtime_error("Account " + accountNumber_ + " is frozen.");
        }
        if (status_ == AccountStatus::Closed) {
            throw std::runtime_error("Account " + accountNumber_ + " is closed.");
        }
    }

    Transaction deposit(
        std::int64_t amountCents,
        const std::string& txId,
        const std::string& note,
        const std::string& timestamp
    ) {
        ensureActive();
        if (amountCents <= 0) {
            throw std::invalid_argument("Deposit amount must be greater than zero.");
        }
        balanceCents_ += amountCents;
        Transaction tx(
            txId,
            accountNumber_,
            TransactionType::Deposit,
            amountCents,
            balanceCents_,
            "",
            note.empty() ? "Cash / direct deposit" : note,
            timestamp
        );
        transactions_.push_back(tx);
        return tx;
    }

    Transaction withdraw(
        std::int64_t amountCents,
        const std::string& txId,
        const std::string& note,
        const std::string& timestamp
    ) {
        ensureActive();
        if (amountCents <= 0) {
            throw std::invalid_argument("Withdrawal amount must be greater than zero.");
        }
        if (amountCents > balanceCents_) {
            throw std::runtime_error(
                "Insufficient funds in account " + accountNumber_ +
                " (Available: " + formatCurrency(balanceCents_) + ")."
            );
        }
        balanceCents_ -= amountCents;
        Transaction tx(
            txId,
            accountNumber_,
            TransactionType::Withdrawal,
            amountCents,
            balanceCents_,
            "",
            note.empty() ? "Account withdrawal" : note,
            timestamp
        );
        transactions_.push_back(tx);
        return tx;
    }

    Transaction applyTransferOut(
        std::int64_t amountCents,
        const std::string& toAccountNumber,
        const std::string& txId,
        const std::string& note,
        const std::string& timestamp
    ) {
        ensureActive();
        if (amountCents <= 0) {
            throw std::invalid_argument("Transfer amount must be greater than zero.");
        }
        if (amountCents > balanceCents_) {
            throw std::runtime_error(
                "Insufficient funds in source account " + accountNumber_ +
                " (Available: " + formatCurrency(balanceCents_) + ")."
            );
        }
        balanceCents_ -= amountCents;
        Transaction tx(
            txId,
            accountNumber_,
            TransactionType::TransferOut,
            amountCents,
            balanceCents_,
            toAccountNumber,
            note.empty() ? ("Transfer to " + toAccountNumber) : note,
            timestamp
        );
        transactions_.push_back(tx);
        return tx;
    }

    Transaction applyTransferIn(
        std::int64_t amountCents,
        const std::string& fromAccountNumber,
        const std::string& txId,
        const std::string& note,
        const std::string& timestamp
    ) {
        ensureActive();
        if (amountCents <= 0) {
            throw std::invalid_argument("Transfer amount must be greater than zero.");
        }
        balanceCents_ += amountCents;
        Transaction tx(
            txId,
            accountNumber_,
            TransactionType::TransferIn,
            amountCents,
            balanceCents_,
            fromAccountNumber,
            note.empty() ? ("Transfer from " + fromAccountNumber) : note,
            timestamp
        );
        transactions_.push_back(tx);
        return tx;
    }

    void setStatus(AccountStatus newStatus) {
        if (status_ == AccountStatus::Closed && newStatus != AccountStatus::Closed) {
            throw std::runtime_error("Closed accounts cannot be reopened.");
        }
        if (newStatus == AccountStatus::Closed && balanceCents_ != 0) {
            throw std::runtime_error(
                "Account balance must be $0.00 before closing (current balance: " +
                formatCurrency(balanceCents_) + ")."
            );
        }
        status_ = newStatus;
    }

    std::vector<Transaction> getRecentTransactions(std::size_t limit) const {
        std::vector<Transaction> recent;
        std::size_t count = (limit == 0 || limit >= transactions_.size())
            ? transactions_.size()
            : limit;
        recent.reserve(count);
        for (std::size_t i = 0; i < count; ++i) {
            recent.push_back(transactions_[transactions_.size() - 1 - i]);
        }
        return recent;
    }

    void displayInfo(std::ostream& os, std::size_t recentLimit = 5) const {
        os << "==================================================\n"
           << "Account Number   : " << accountNumber_ << "\n"
           << "Customer ID      : " << customerId_ << "\n"
           << "Account Type     : " << accountTypeToString(type_) << "\n"
           << "Status           : " << accountStatusToString(status_) << "\n"
           << "Current Balance  : " << formatCurrency(balanceCents_) << "\n"
           << "Opened (UTC)     : " << createdAt_ << "\n"
           << "Total Txns       : " << transactions_.size() << "\n";

        auto recent = getRecentTransactions(recentLimit);
        if (recent.empty()) {
            os << "Recent Txns      : None\n";
        } else {
            os << "Recent Transactions (newest first):\n";
            for (const auto& tx : recent) {
                os << "  - " << tx.formatLine() << "\n";
            }
        }
        os << "==================================================\n";
    }

private:
    std::string accountNumber_;
    std::string customerId_;
    AccountType type_{AccountType::Checking};
    std::int64_t balanceCents_{0};
    AccountStatus status_{AccountStatus::Active};
    std::string createdAt_;
    std::vector<Transaction> transactions_;
};

class Customer {
public:
    Customer() = default;

    Customer(
        std::string customerId,
        std::string fullName,
        std::string email,
        std::string phone,
        std::string address,
        std::string createdAt
    )
        : customerId_(std::move(customerId)),
          fullName_(std::move(fullName)),
          email_(std::move(email)),
          phone_(std::move(phone)),
          address_(std::move(address)),
          createdAt_(std::move(createdAt)) {}

    const std::string& getCustomerId() const { return customerId_; }
    const std::string& getFullName() const { return fullName_; }
    const std::string& getEmail() const { return email_; }
    const std::string& getPhone() const { return phone_; }
    const std::string& getAddress() const { return address_; }
    const std::string& getCreatedAt() const { return createdAt_; }
    const std::vector<std::string>& getAccountNumbers() const { return accountNumbers_; }

    void updateContactInfo(
        const std::string& fullName,
        const std::string& email,
        const std::string& phone,
        const std::string& address
    ) {
        fullName_ = fullName;
        email_ = email;
        phone_ = phone;
        address_ = address;
    }

    void addAccountNumber(const std::string& accountNumber) {
        if (std::find(accountNumbers_.begin(), accountNumbers_.end(), accountNumber) == accountNumbers_.end()) {
            accountNumbers_.push_back(accountNumber);
        }
    }

private:
    std::string customerId_;
    std::string fullName_;
    std::string email_;
    std::string phone_;
    std::string address_;
    std::string createdAt_;
    std::vector<std::string> accountNumbers_;
};

class BankSystem {
public:
    Customer createCustomer(
        const std::string& rawName,
        const std::string& rawEmail,
        const std::string& rawPhone,
        const std::string& rawAddress
    ) {
        std::string fullName = sanitizeField(rawName);
        std::string email = sanitizeField(rawEmail);
        std::string phone = sanitizeField(rawPhone);
        std::string address = sanitizeField(rawAddress);

        if (fullName.size() < 2) {
            throw std::invalid_argument("Customer name must be at least 2 characters.");
        }
        if (!isValidEmail(email)) {
            throw std::invalid_argument("Please enter a valid email address.");
        }
        if (!isValidPhone(phone)) {
            throw std::invalid_argument("Phone number must contain 7 to 15 digits.");
        }
        if (address.empty()) {
            throw std::invalid_argument("Customer address cannot be empty.");
        }

        std::string lowerEmail = toLower(email);
        for (const auto& id : customerOrder_) {
            if (toLower(customers_.at(id).getEmail()) == lowerEmail) {
                throw std::runtime_error("A customer with email '" + email + "' already exists.");
            }
        }

        std::string customerId = generateCustomerId();
        Customer customer(customerId, fullName, email, phone, address, currentUtcTimestamp());
        customers_[customerId] = customer;
        customerOrder_.push_back(customerId);
        return customer;
    }

    Customer updateCustomer(
        const std::string& customerId,
        const std::string& rawName,
        const std::string& rawEmail,
        const std::string& rawPhone,
        const std::string& rawAddress
    ) {
        auto it = customers_.find(trim(customerId));
        if (it == customers_.end()) {
            throw std::runtime_error("Customer not found: " + customerId);
        }

        std::string fullName = sanitizeField(rawName);
        std::string email = sanitizeField(rawEmail);
        std::string phone = sanitizeField(rawPhone);
        std::string address = sanitizeField(rawAddress);

        if (fullName.size() < 2) {
            throw std::invalid_argument("Customer name must be at least 2 characters.");
        }
        if (!isValidEmail(email)) {
            throw std::invalid_argument("Please enter a valid email address.");
        }
        if (!isValidPhone(phone)) {
            throw std::invalid_argument("Phone number must contain 7 to 15 digits.");
        }
        if (address.empty()) {
            throw std::invalid_argument("Customer address cannot be empty.");
        }

        std::string lowerEmail = toLower(email);
        for (const auto& id : customerOrder_) {
            if (id != it->first && toLower(customers_.at(id).getEmail()) == lowerEmail) {
                throw std::runtime_error("Another customer already uses email '" + email + "'.");
            }
        }

        it->second.updateContactInfo(fullName, email, phone, address);
        return it->second;
    }

    Account openAccount(
        const std::string& rawCustomerId,
        AccountType type,
        std::int64_t initialDepositCents,
        const std::string& rawNote = ""
    ) {
        std::string customerId = trim(rawCustomerId);
        auto custIt = customers_.find(customerId);
        if (custIt == customers_.end()) {
            throw std::runtime_error("Customer not found: " + customerId);
        }
        if (initialDepositCents < 0) {
            throw std::invalid_argument("Initial deposit cannot be negative.");
        }

        std::string accountNumber = generateAccountNumber();
        std::string now = currentUtcTimestamp();
        Account account(accountNumber, customerId, type, 0, AccountStatus::Active, now);

        if (initialDepositCents > 0) {
            std::string note = sanitizeField(rawNote);
            account.deposit(
                initialDepositCents,
                generateTransactionId(),
                note.empty() ? "Opening deposit" : note,
                now
            );
        }

        accounts_[accountNumber] = account;
        accountOrder_.push_back(accountNumber);
        custIt->second.addAccountNumber(accountNumber);
        return accounts_.at(accountNumber);
    }

    void setAccountStatus(const std::string& rawAccountNumber, AccountStatus newStatus) {
        Account& acc = requireAccount(rawAccountNumber);
        acc.setStatus(newStatus);
    }

    Transaction deposit(
        const std::string& rawAccountNumber,
        std::int64_t amountCents,
        const std::string& rawNote = ""
    ) {
        Account& acc = requireAccount(rawAccountNumber);
        return acc.deposit(amountCents, generateTransactionId(), sanitizeField(rawNote), currentUtcTimestamp());
    }

    Transaction withdraw(
        const std::string& rawAccountNumber,
        std::int64_t amountCents,
        const std::string& rawNote = ""
    ) {
        Account& acc = requireAccount(rawAccountNumber);
        return acc.withdraw(amountCents, generateTransactionId(), sanitizeField(rawNote), currentUtcTimestamp());
    }

    std::pair<Transaction, Transaction> transferFunds(
        const std::string& rawFromAccount,
        const std::string& rawToAccount,
        std::int64_t amountCents,
        const std::string& rawNote = ""
    ) {
        std::string fromAccNum = trim(rawFromAccount);
        std::string toAccNum = trim(rawToAccount);
        if (fromAccNum == toAccNum) {
            throw std::invalid_argument("Source and destination accounts must be different.");
        }

        Account& fromAcc = requireAccount(fromAccNum);
        Account& toAcc = requireAccount(toAccNum);

        // Validate both accounts and sufficient balance before mutating either account.
        fromAcc.ensureActive();
        toAcc.ensureActive();
        if (amountCents <= 0) {
            throw std::invalid_argument("Transfer amount must be greater than zero.");
        }
        if (amountCents > fromAcc.getBalanceCents()) {
            throw std::runtime_error(
                "Insufficient funds in source account " + fromAccNum +
                " (Available: " + formatCurrency(fromAcc.getBalanceCents()) + ")."
            );
        }

        std::string note = sanitizeField(rawNote);
        std::string now = currentUtcTimestamp();
        std::string outTxId = generateTransactionId();
        std::string inTxId = generateTransactionId();

        Transaction outTx = fromAcc.applyTransferOut(amountCents, toAccNum, outTxId, note, now);
        Transaction inTx = toAcc.applyTransferIn(amountCents, fromAccNum, inTxId, note, now);
        return {outTx, inTx};
    }

    const Customer& getCustomer(const std::string& customerId) const {
        auto it = customers_.find(trim(customerId));
        if (it == customers_.end()) {
            throw std::runtime_error("Customer not found: " + customerId);
        }
        return it->second;
    }

    const Account& getAccount(const std::string& accountNumber) const {
        auto it = accounts_.find(trim(accountNumber));
        if (it == accounts_.end()) {
            throw std::runtime_error("Account not found: " + accountNumber);
        }
        return it->second;
    }

    std::vector<Customer> listCustomers() const {
        std::vector<Customer> result;
        result.reserve(customerOrder_.size());
        for (const auto& id : customerOrder_) {
            result.push_back(customers_.at(id));
        }
        return result;
    }

    std::vector<Account> listAccounts() const {
        std::vector<Account> result;
        result.reserve(accountOrder_.size());
        for (const auto& num : accountOrder_) {
            result.push_back(accounts_.at(num));
        }
        return result;
    }

    std::vector<Transaction> getRecentTransactions(const std::string& accountNumber, std::size_t limit) const {
        return getAccount(accountNumber).getRecentTransactions(limit);
    }

    std::vector<Transaction> getAllRecentTransactions(std::size_t limit) const {
        std::vector<Transaction> all;
        for (const auto& accNum : accountOrder_) {
            const auto& txs = accounts_.at(accNum).getTransactions();
            all.insert(all.end(), txs.begin(), txs.end());
        }
        std::sort(all.begin(), all.end(), [](const Transaction& a, const Transaction& b) {
            if (a.getTimestamp() != b.getTimestamp()) {
                return a.getTimestamp() > b.getTimestamp();
            }
            return a.getTransactionId() > b.getTransactionId();
        });
        if (limit > 0 && all.size() > limit) {
            all.resize(limit);
        }
        return all;
    }

    const Transaction* findTransactionById(const std::string& txId) const {
        std::string target = trim(txId);
        for (const auto& accNum : accountOrder_) {
            for (const auto& tx : accounts_.at(accNum).getTransactions()) {
                if (tx.getTransactionId() == target) {
                    return &tx;
                }
            }
        }
        return nullptr;
    }

    std::int64_t getCustomerTotalBalanceCents(const std::string& customerId) const {
        const Customer& cust = getCustomer(customerId);
        std::int64_t total = 0;
        for (const auto& accNum : cust.getAccountNumbers()) {
            total += getAccount(accNum).getBalanceCents();
        }
        return total;
    }

    void displayCustomerInfo(const std::string& customerId, std::ostream& os) const {
        const Customer& cust = getCustomer(customerId);
        os << "==================================================\n"
           << "Customer ID      : " << cust.getCustomerId() << "\n"
           << "Full Name        : " << cust.getFullName() << "\n"
           << "Email            : " << cust.getEmail() << "\n"
           << "Phone            : " << cust.getPhone() << "\n"
           << "Address          : " << cust.getAddress() << "\n"
           << "Member Since     : " << cust.getCreatedAt() << "\n"
           << "Combined Balance : " << formatCurrency(getCustomerTotalBalanceCents(customerId)) << "\n"
           << "Accounts (" << cust.getAccountNumbers().size() << "):\n";
        if (cust.getAccountNumbers().empty()) {
            os << "  (No accounts opened yet)\n";
        } else {
            for (const auto& accNum : cust.getAccountNumbers()) {
                const Account& acc = getAccount(accNum);
                os << "  - " << acc.getAccountNumber()
                   << " [" << accountTypeToString(acc.getType()) << ", "
                   << accountStatusToString(acc.getStatus()) << "] Balance: "
                   << formatCurrency(acc.getBalanceCents()) << "\n";
            }
        }
        os << "==================================================\n";
    }

    bool saveToFile(const std::string& filePath) const {
        std::ofstream out(filePath, std::ios::trunc);
        if (!out.is_open()) {
            return false;
        }
        out << "BANK_DB|1|" << nextCustomerSeq_ << "|" << nextAccountSeq_ << "|" << nextTransactionSeq_ << "\n";
        for (const auto& custId : customerOrder_) {
            const Customer& c = customers_.at(custId);
            out << "CUST|" << c.getCustomerId() << "|" << c.getFullName() << "|"
                << c.getEmail() << "|" << c.getPhone() << "|" << c.getAddress() << "|"
                << c.getCreatedAt() << "\n";
        }
        for (const auto& accNum : accountOrder_) {
            const Account& a = accounts_.at(accNum);
            out << "ACCT|" << a.getAccountNumber() << "|" << a.getCustomerId() << "|"
                << accountTypeToString(a.getType()) << "|" << a.getBalanceCents() << "|"
                << accountStatusToString(a.getStatus()) << "|" << a.getCreatedAt() << "\n";
            for (const auto& tx : a.getTransactions()) {
                out << "TXN|" << tx.getTransactionId() << "|" << tx.getAccountNumber() << "|"
                    << transactionTypeToString(tx.getType()) << "|" << tx.getAmountCents() << "|"
                    << tx.getBalanceAfterCents() << "|" << tx.getCounterpartyAccount() << "|"
                    << tx.getDescription() << "|" << tx.getTimestamp() << "\n";
            }
        }
        return out.good();
    }

    bool loadFromFile(const std::string& filePath) {
        std::ifstream in(filePath);
        if (!in.is_open()) {
            return false;
        }

        std::unordered_map<std::string, Customer> loadedCustomers;
        std::vector<std::string> loadedCustomerOrder;
        std::unordered_map<std::string, Account> loadedAccounts;
        std::vector<std::string> loadedAccountOrder;
        std::size_t custSeq = 1001;
        std::size_t accSeq = 100001;
        std::size_t txSeq = 1;

        std::string line;
        while (std::getline(in, line)) {
            if (line.empty()) {
                continue;
            }
            auto parts = splitFields(line, '|');
            if (parts.empty()) {
                continue;
            }
            if (parts[0] == "BANK_DB" && parts.size() >= 5) {
                custSeq = static_cast<std::size_t>(std::stoull(parts[2]));
                accSeq = static_cast<std::size_t>(std::stoull(parts[3]));
                txSeq = static_cast<std::size_t>(std::stoull(parts[4]));
            } else if (parts[0] == "CUST" && parts.size() >= 7) {
                Customer c(parts[1], parts[2], parts[3], parts[4], parts[5], parts[6]);
                loadedCustomers[parts[1]] = c;
                loadedCustomerOrder.push_back(parts[1]);
            } else if (parts[0] == "ACCT" && parts.size() >= 7) {
                AccountType type = AccountType::Checking;
                AccountStatus status = AccountStatus::Active;
                parseAccountType(parts[3], type);
                parseAccountStatus(parts[5], status);
                std::int64_t bal = std::stoll(parts[4]);
                Account a(parts[1], parts[2], type, bal, status, parts[6]);
                loadedAccounts[parts[1]] = a;
                loadedAccountOrder.push_back(parts[1]);
                auto cIt = loadedCustomers.find(parts[2]);
                if (cIt != loadedCustomers.end()) {
                    cIt->second.addAccountNumber(parts[1]);
                }
            } else if (parts[0] == "TXN" && parts.size() >= 9) {
                TransactionType txType = TransactionType::Deposit;
                parseTransactionType(parts[3], txType);
                std::int64_t amount = std::stoll(parts[4]);
                std::int64_t balAfter = std::stoll(parts[5]);
                Transaction tx(parts[1], parts[2], txType, amount, balAfter, parts[6], parts[7], parts[8]);
                auto aIt = loadedAccounts.find(parts[2]);
                if (aIt != loadedAccounts.end()) {
                    aIt->second.addLoadedTransaction(tx);
                }
            }
        }

        customers_ = std::move(loadedCustomers);
        customerOrder_ = std::move(loadedCustomerOrder);
        accounts_ = std::move(loadedAccounts);
        accountOrder_ = std::move(loadedAccountOrder);
        nextCustomerSeq_ = custSeq;
        nextAccountSeq_ = accSeq;
        nextTransactionSeq_ = txSeq;
        return true;
    }

private:
    std::unordered_map<std::string, Customer> customers_;
    std::vector<std::string> customerOrder_;
    std::unordered_map<std::string, Account> accounts_;
    std::vector<std::string> accountOrder_;

    std::size_t nextCustomerSeq_{1001};
    std::size_t nextAccountSeq_{100001};
    std::size_t nextTransactionSeq_{1};

    Account& requireAccount(const std::string& rawAccountNumber) {
        std::string num = trim(rawAccountNumber);
        auto it = accounts_.find(num);
        if (it == accounts_.end()) {
            throw std::runtime_error("Account not found: " + num);
        }
        return it->second;
    }

    std::string generateCustomerId() {
        std::ostringstream oss;
        oss << "CUST-" << nextCustomerSeq_++;
        return oss.str();
    }

    std::string generateAccountNumber() {
        std::ostringstream oss;
        oss << "ACC-" << nextAccountSeq_++;
        return oss.str();
    }

    std::string generateTransactionId() {
        std::ostringstream oss;
        oss << "TXN-" << std::setw(6) << std::setfill('0') << nextTransactionSeq_++;
        return oss.str();
    }

    static std::vector<std::string> splitFields(const std::string& line, char delim) {
        std::vector<std::string> fields;
        std::size_t start = 0;
        while (true) {
            std::size_t pos = line.find(delim, start);
            if (pos == std::string::npos) {
                fields.push_back(line.substr(start));
                break;
            }
            fields.push_back(line.substr(start, pos - start));
            start = pos + 1;
        }
        return fields;
    }
};

}  // namespace banking

namespace {

std::string promptLine(const std::string& prompt) {
    std::cout << prompt;
    std::string line;
    std::getline(std::cin, line);
    return line;
}

std::int64_t promptAmountCents(const std::string& prompt) {
    while (true) {
        std::string raw = promptLine(prompt);
        std::int64_t cents = 0;
        if (banking::parseDollarsToCents(raw, cents)) {
            return cents;
        }
        std::cout << "Invalid amount. Enter a non-negative number (e.g. 250 or 250.50).\n";
    }
}

void seedDemoData(banking::BankSystem& bank) {
    auto c1 = bank.createCustomer("Aarav Sharma", "aarav.sharma@example.com", "+91-9876543210", "42 MG Road, Bengaluru");
    auto c2 = bank.createCustomer("Priya Nair", "priya.nair@example.com", "+91-9123456780", "18 Park Street, Chennai");

    auto a1 = bank.openAccount(c1.getCustomerId(), banking::AccountType::Checking, 250000, "Initial checking funding");
    auto a2 = bank.openAccount(c1.getCustomerId(), banking::AccountType::Savings, 500000, "Emergency savings");
    auto a3 = bank.openAccount(c2.getCustomerId(), banking::AccountType::Checking, 180000, "Salary account opening");

    bank.deposit(a1.getAccountNumber(), 45000, "Freelance payout");
    bank.withdraw(a1.getAccountNumber(), 12500, "Utility bill payment");
    bank.transferFunds(a1.getAccountNumber(), a3.getAccountNumber(), 35000, "Shared project reimbursement");
    bank.transferFunds(a2.getAccountNumber(), a1.getAccountNumber(), 25000, "Monthly checking top-up");
}

int runSelfTests() {
    using namespace banking;
    int passed = 0;
    auto check = [&](bool cond, const std::string& name) {
        if (!cond) {
            std::cerr << "[FAIL] " << name << "\n";
            throw std::runtime_error("Test failed: " + name);
        }
        ++passed;
        std::cout << "[PASS] " << name << "\n";
    };

    BankSystem bank;

    // 1. Customer creation & validation
    Customer c1 = bank.createCustomer("Alice Carter", "alice@example.com", "555-123-4567", "101 Main St");
    Customer c2 = bank.createCustomer("Bob Smith", "bob@example.com", "555-987-6543", "202 Oak Ave");
    check(c1.getCustomerId() == "CUST-1001", "Customer sequential ID generation");

    bool duplicateRejected = false;
    try {
        bank.createCustomer("Alice Two", "ALICE@example.com", "555-000-1111", "99 Elm St");
    } catch (const std::runtime_error&) {
        duplicateRejected = true;
    }
    check(duplicateRejected, "Duplicate customer email rejected");

    // 2. Account creation & initial deposit
    Account a1 = bank.openAccount(c1.getCustomerId(), AccountType::Checking, 100000, "Opening");
    Account a2 = bank.openAccount(c2.getCustomerId(), AccountType::Savings, 50000, "Opening");
    check(a1.getBalanceCents() == 100000 && a2.getBalanceCents() == 50000, "Accounts created with opening balances");

    // 3. Deposit & withdrawal
    bank.deposit(a1.getAccountNumber(), 25050, "Paycheck");
    check(bank.getAccount(a1.getAccountNumber()).getBalanceCents() == 125050, "Deposit updates balance accurately");

    bank.withdraw(a1.getAccountNumber(), 25050, "ATM");
    check(bank.getAccount(a1.getAccountNumber()).getBalanceCents() == 100000, "Withdrawal updates balance accurately");

    bool overdraftRejected = false;
    try {
        bank.withdraw(a1.getAccountNumber(), 999999, "Too large");
    } catch (const std::runtime_error&) {
        overdraftRejected = true;
    }
    check(overdraftRejected, "Overdraft withdrawal rejected");

    // 4. Fund transfers
    auto transferPair = bank.transferFunds(a1.getAccountNumber(), a2.getAccountNumber(), 30000, "Rent split");
    check(
        bank.getAccount(a1.getAccountNumber()).getBalanceCents() == 70000 &&
        bank.getAccount(a2.getAccountNumber()).getBalanceCents() == 80000,
        "Fund transfer atomically debits source and credits destination"
    );
    check(
        transferPair.first.getType() == TransactionType::TransferOut &&
        transferPair.first.getCounterpartyAccount() == a2.getAccountNumber() &&
        transferPair.second.getType() == TransactionType::TransferIn &&
        transferPair.second.getCounterpartyAccount() == a1.getAccountNumber(),
        "Transfer records linked counterparty accounts"
    );

    bool selfTransferRejected = false;
    try {
        bank.transferFunds(a1.getAccountNumber(), a1.getAccountNumber(), 1000, "Self");
    } catch (const std::invalid_argument&) {
        selfTransferRejected = true;
    }
    check(selfTransferRejected, "Self-transfer rejected");

    // 5. Account freeze & close checks
    bank.setAccountStatus(a2.getAccountNumber(), AccountStatus::Frozen);
    bool frozenDepositRejected = false;
    try {
        bank.deposit(a2.getAccountNumber(), 1000, "Blocked");
    } catch (const std::runtime_error&) {
        frozenDepositRejected = true;
    }
    check(frozenDepositRejected, "Transactions blocked on frozen account");
    bank.setAccountStatus(a2.getAccountNumber(), AccountStatus::Active);

    // 6. Transaction history & recent retrieval
    auto recentA1 = bank.getRecentTransactions(a1.getAccountNumber(), 2);
    check(recentA1.size() == 2 && recentA1[0].getType() == TransactionType::TransferOut, "Recent transactions ordered newest first");

    // 7. Persistence round-trip
    const std::string testDb = "test_bank_data.tmp";
    check(bank.saveToFile(testDb), "Save database to disk");
    BankSystem restored;
    check(restored.loadFromFile(testDb), "Load database from disk");
    std::remove(testDb.c_str());

    check(
        restored.getAccount(a1.getAccountNumber()).getBalanceCents() == 70000 &&
        restored.getAccount(a2.getAccountNumber()).getBalanceCents() == 80000 &&
        restored.getRecentTransactions(a1.getAccountNumber(), 10).size() == 4,
        "Restored balances and transaction history match"
    );

    std::cout << "\nAll " << passed << " self-tests passed.\n";
    return 0;
}

void printMenu() {
    std::cout << "\n========== CodeAlpha Banking System ==========\n"
              << " 1. Create Customer\n"
              << " 2. Update Customer Profile\n"
              << " 3. Open Account for Customer\n"
              << " 4. Manage Account Status (Active / Freeze / Close)\n"
              << " 5. Deposit Funds\n"
              << " 6. Withdraw Funds\n"
              << " 7. Transfer Funds\n"
              << " 8. View Account Info & Recent Transactions\n"
              << " 9. View Customer Profile & Accounts\n"
              << "10. View Transaction Details by ID\n"
              << "11. List All Customers & Accounts\n"
              << " 0. Save & Exit\n"
              << "==============================================\n";
}

}  // namespace

int main(int argc, char* argv[]) {
    if (argc > 1 && std::string(argv[1]) == "--test") {
        try {
            return runSelfTests();
        } catch (const std::exception& ex) {
            std::cerr << "Test suite aborted: " << ex.what() << "\n";
            return 1;
        }
    }

    const std::string dbPath = "bank_data.db";
    banking::BankSystem bank;
    if (bank.loadFromFile(dbPath)) {
        std::cout << "Loaded existing bank records from '" << dbPath << "'.\n";
    } else {
        seedDemoData(bank);
        bank.saveToFile(dbPath);
        std::cout << "Initialized demo customers & accounts and saved to '" << dbPath << "'.\n";
    }

    while (true) {
        printMenu();
        std::string choice = banking::trim(promptLine("Select an option: "));
        try {
            if (choice == "1") {
                std::string name = promptLine("Full name: ");
                std::string email = promptLine("Email: ");
                std::string phone = promptLine("Phone: ");
                std::string address = promptLine("Address: ");
                auto c = bank.createCustomer(name, email, phone, address);
                bank.saveToFile(dbPath);
                std::cout << "Created customer " << c.getCustomerId() << " (" << c.getFullName() << ").\n";
            } else if (choice == "2") {
                std::string id = promptLine("Customer ID (e.g. CUST-1001): ");
                std::string name = promptLine("New full name: ");
                std::string email = promptLine("New email: ");
                std::string phone = promptLine("New phone: ");
                std::string address = promptLine("New address: ");
                auto c = bank.updateCustomer(id, name, email, phone, address);
                bank.saveToFile(dbPath);
                std::cout << "Updated customer " << c.getCustomerId() << ".\n";
            } else if (choice == "3") {
                std::string custId = promptLine("Customer ID (e.g. CUST-1001): ");
                std::string typeStr = promptLine("Account type (1=Checking, 2=Savings, 3=Business): ");
                banking::AccountType type = banking::AccountType::Checking;
                if (!banking::parseAccountType(typeStr, type)) {
                    std::cout << "Invalid account type.\n";
                    continue;
                }
                std::int64_t initialCents = promptAmountCents("Initial deposit ($): ");
                std::string note = promptLine("Opening note (optional): ");
                auto acc = bank.openAccount(custId, type, initialCents, note);
                bank.saveToFile(dbPath);
                std::cout << "Opened " << banking::accountTypeToString(acc.getType())
                          << " account " << acc.getAccountNumber()
                          << " with balance " << banking::formatCurrency(acc.getBalanceCents()) << ".\n";
            } else if (choice == "4") {
                std::string accNum = promptLine("Account number (e.g. ACC-100001): ");
                std::string st = promptLine("New status (active / frozen / closed): ");
                banking::AccountStatus status = banking::AccountStatus::Active;
                if (!banking::parseAccountStatus(st, status)) {
                    std::cout << "Invalid status.\n";
                    continue;
                }
                bank.setAccountStatus(accNum, status);
                bank.saveToFile(dbPath);
                std::cout << "Updated " << accNum << " status to " << banking::accountStatusToString(status) << ".\n";
            } else if (choice == "5") {
                std::string accNum = promptLine("Account number: ");
                std::int64_t cents = promptAmountCents("Deposit amount ($): ");
                std::string note = promptLine("Note (optional): ");
                auto tx = bank.deposit(accNum, cents, note);
                bank.saveToFile(dbPath);
                std::cout << "Deposit successful! TxID: " << tx.getTransactionId()
                          << " | New Balance: " << banking::formatCurrency(tx.getBalanceAfterCents()) << "\n";
            } else if (choice == "6") {
                std::string accNum = promptLine("Account number: ");
                std::int64_t cents = promptAmountCents("Withdrawal amount ($): ");
                std::string note = promptLine("Note (optional): ");
                auto tx = bank.withdraw(accNum, cents, note);
                bank.saveToFile(dbPath);
                std::cout << "Withdrawal successful! TxID: " << tx.getTransactionId()
                          << " | New Balance: " << banking::formatCurrency(tx.getBalanceAfterCents()) << "\n";
            } else if (choice == "7") {
                std::string fromAcc = promptLine("Source account number: ");
                std::string toAcc = promptLine("Destination account number: ");
                std::int64_t cents = promptAmountCents("Transfer amount ($): ");
                std::string note = promptLine("Note (optional): ");
                auto pair = bank.transferFunds(fromAcc, toAcc, cents, note);
                bank.saveToFile(dbPath);
                std::cout << "Transfer successful!\n"
                          << "  Debit  " << pair.first.getTransactionId()
                          << " | Source Balance: " << banking::formatCurrency(pair.first.getBalanceAfterCents()) << "\n"
                          << "  Credit " << pair.second.getTransactionId()
                          << " | Target Balance: " << banking::formatCurrency(pair.second.getBalanceAfterCents()) << "\n";
            } else if (choice == "8") {
                std::string accNum = promptLine("Account number: ");
                std::string limitStr = banking::trim(promptLine("Number of recent transactions to view (default 10, 0=all): "));
                std::size_t limit = 10;
                if (!limitStr.empty()) {
                    limit = static_cast<std::size_t>(std::stoull(limitStr));
                }
                bank.getAccount(accNum).displayInfo(std::cout, limit);
            } else if (choice == "9") {
                std::string custId = promptLine("Customer ID: ");
                bank.displayCustomerInfo(custId, std::cout);
            } else if (choice == "10") {
                std::string txId = promptLine("Transaction ID (e.g. TXN-000001): ");
                const banking::Transaction* tx = bank.findTransactionById(txId);
                if (tx == nullptr) {
                    std::cout << "Transaction not found: " << txId << "\n";
                } else {
                    std::cout << "---------- Transaction Details ----------\n";
                    tx->displayDetails(std::cout);
                    std::cout << "-----------------------------------------\n";
                }
            } else if (choice == "11") {
                auto customers = bank.listCustomers();
                std::cout << "\nCustomers (" << customers.size() << "):\n";
                for (const auto& c : customers) {
                    std::cout << "  " << c.getCustomerId() << " | " << c.getFullName()
                              << " | " << c.getEmail() << " | Accounts: " << c.getAccountNumbers().size()
                              << " | Combined: " << banking::formatCurrency(bank.getCustomerTotalBalanceCents(c.getCustomerId())) << "\n";
                }
                auto accounts = bank.listAccounts();
                std::cout << "\nAccounts (" << accounts.size() << "):\n";
                for (const auto& a : accounts) {
                    std::cout << "  " << a.getAccountNumber() << " | Owner: " << a.getCustomerId()
                              << " | " << banking::accountTypeToString(a.getType())
                              << " | " << banking::accountStatusToString(a.getStatus())
                              << " | Balance: " << banking::formatCurrency(a.getBalanceCents()) << "\n";
                }
            } else if (choice == "0") {
                bank.saveToFile(dbPath);
                std::cout << "Saved records to '" << dbPath << "'. Goodbye!\n";
                break;
            } else {
                std::cout << "Unknown option. Please select 0-11.\n";
            }
        } catch (const std::exception& ex) {
            std::cout << "Error: " << ex.what() << "\n";
        }
    }
    return 0;
}
