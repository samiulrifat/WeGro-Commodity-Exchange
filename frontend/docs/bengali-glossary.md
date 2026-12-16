# Bengali in the app: glossary and review guide

This is for the native speaker who checks the Bengali (NFR-8), and for anyone adding strings later. Every string the app shows is in `docs/translations-review.csv`. Regenerate it with `npm run i18n:review` after changes.

## How to review

Open `translations-review.csv` in a spreadsheet. It has one row per string:

| Column | What it holds |
|---|---|
| key | Where the string lives in `src/i18n/bn.ts` |
| area | The screen or part of the app it appears on |
| english | The English string |
| bengali | The Bengali string, which is what to check |
| blanks | Values the app fills in, such as `{{produce}}`. Keep every blank in your version. |
| reviewer note | Free for your comments and corrections |

Please check that each string:

- reads naturally to a farmer or an office worker in Bangladesh;
- means the same as the English;
- uses the terms below.

If a term below is wrong, change it here first; a test then lists every string still using the old word.

## What the app does by itself

- **Digits.** Numbers, amounts and dates show Bengali digits: ১২, ৳১,২৩৪.৫০, ২৪ জানুয়ারি ২০২৭. A plain number filled into a sentence, such as a record number in "বুকিং #১২", is converted too. Digits written into a string itself stay as written; examples are the phone number to copy (01712345678), A4, and the code rule 0–9. Write numbers in strings as Bengali digits unless the reader is meant to type or copy them.
- **Money.** Amounts are shown as ৳ with international grouping (৳১,২৩৪,৫৬৭), never lakh and crore.
- **Units.** A `{{unit}}` blank is filled with the catalog's Bengali symbol: কেজি, গ্রাম, লিটার, মি.লি., পিস. Editors set it per unit in the catalog.
- **Plurals.** Bengali has one plural form, so `_one` and `_other` may be the same.
- **Names stay as given.** People, banks, branches and places are shown as they were entered. Crop names come from the catalog in both languages.

## What stays in English

- **WeGro**, the name.
- **File and data formats people handle:** CSV, JSON, PDF, JPEG, PNG, WebP, SMS, QR, A4. The same goes for file and column names they must match exactly: `bank_branches.json`, `payment_reference`, `payee_id`.
- **The ledger's own error names**, shown only to staff (for example `OrderNotOpen`), and the raw ledger values under "লেজারের বিবরণ".
- **Routes in the request log**, such as `/api/orders/bids`.

## Terms

One word per idea, so a reader never wonders whether two words mean two things. The terms marked † are checked by a test (`src/i18n/i18n.test.ts`); the old variant in brackets is what it rejects.

| English | Bengali | Notes |
|---|---|---|
| Booking | বুকিং † | Not রিজার্ভেশন. English says "booking", never "reservation". Not in use now; the test still rejects both |
| Payment proof | পরিশোধের প্রমাণ | |
| Offer | প্রস্তাব † | Not অফার. The marketplace that used it is gone; the test still rejects অফার |
| Delivery | সরবরাহ † | Not ডেলিভারি. Not in use since the marketplace went; the test still rejects ডেলিভারি |
| Fee | ফি | Not in use since the commission replaced the trading fees |
| Warehouse, receipt | গুদাম, রসিদ | |
| Warehouse site | গুদাম | A site and a warehouse are one word |
| Quality check, QC (quality certificate) | মান যাচাই, কিউসি | The inspector checks the crop first and issues a QC (কিউসি দিন); the menu is মান যাচাই. An inspector takes back an unused one: প্রত্যাহার |
| Intake, take in | গ্রহণ, ফসল নেওয়া | The operator takes crop in against its QC (the button is ফসল নিন); the intake date is গুদামে রাখার তারিখ |
| Warehouse operator | গুদাম অপারেটর † | As warehouse staff say it; not পরিচালক, which reads as a director |
| Quality inspector, inspection | মান পরিদর্শক, পরিদর্শন | Issues QCs; confirms or rejects re-checks |
| Re-check | পুনঃযাচাই | As a verb, পুনরায় যাচাই করা |
| Storage term / expired | সংরক্ষণের মেয়াদ / মেয়াদোত্তীর্ণ | A receipt past its term; an order past its end date is শেষ |
| Lot | লট | 1 tonne at a site, as 10 units of 100 kg; the Lot Register is লট রেজিস্টার |
| Unit (100 kg) | ইউনিট † | What lots, orders and collections count in (not একক, which is a unit of measure such as কেজি) |
| Accounts (the team) | হিসাব বিভাগ | |
| Auditor | নিরীক্ষক | |
| Statement | বিবরণী | The bank's statement Accounts checks payments against |
| Record (an entry, e.g. a refund or a payout) | লিপিবদ্ধ করা | A ledger entry on its way is নথিভুক্ত হচ্ছে (Being Recorded) |
| Amount | অঙ্ক | |
| Order | অর্ডার | An order in the order book |
| Buy order (bid) / sell order (ask) | ক্রয় অর্ডার / বিক্রয় অর্ডার | |
| Order book | অর্ডার বই | |
| Trade | লেনদেন | One bid meeting one ask; it waits for the buyer's payment, and lapses unpaid (মেয়াদোত্তীর্ণ) |
| A buyer's payment (the record Accounts checks) | পেমেন্ট | Buyer Payments is ক্রেতার পেমেন্ট; accepted / rejected / under review: গৃহীত / প্রত্যাখ্যাত / যাচাই চলছে |
| Pay, paid (the act) | পরিশোধ, পরিশোধিত | Also a loan repaid. A payment proof is পরিশোধের প্রমাণ |
| Refund | ফেরত | Money accepted for a trade that lapsed; Refund Due is ফেরত বাকি |
| Seller payout | বিক্রেতাকে পরিশোধ | The menu Seller Payouts; one payout is বিক্রেতার পরিশোধ |
| Expected / Realized / Final Payable | প্রত্যাশিত / বাস্তবায়িত / চূড়ান্ত প্রদেয় | |
| Commission | কমিশন | WeGro's share, off the seller's payout |
| Other costs | অন্যান্য খরচ | Line items Accounts adds to a payout |
| Price (per unit) | দর † | Not দাম, which is kept for a cost: what is paid in all |
| Cost (quantity × price) | দাম | What a trade comes to in all |
| Price unit | দরের একক † | What a price is per, such as কেজি; not দামের একক |
| Opening price | শুরুর দর | Set by an admin before a product first trades |
| Daily price limit | দৈনিক দরসীমা | |
| Exchange (the menu section) | এক্সচেঞ্জ | As in ঢাকা স্টক এক্সচেঞ্জ |
| Markets (the product price list) | বাজারদর | |
| Last price | শেষ দর | The latest trade's price. A day's closing price is the same word: its last trade |
| A day's first trade price (open) | প্রথম দর | In the price history; not শুরুর দর, which is the admin-set opening price |
| Previous close | আগের শেষ দর † | What today's change is measured from; also আগের দিনের শেষ দর. Not সমাপনী দাম |
| Change (up / down / unchanged) | বেড়েছে / কমেছে / অপরিবর্তিত | |
| Crop prices (the public price pages) | ফসলের দর | Open to anyone, without signing in |
| Price history | দরের ইতিহাস | |
| Quantity traded (volume) | পরিমাণ | In kilograms; "আজ লেনদেন হয়েছে" where it stands alone |
| Price step (tick) | দরের ধাপ † | Not দামের ধাপ |
| Least at once (an ask's minimum) | একবারে সর্বনিম্ন | |
| Open / filled / stopped / cancelled / ended (an order) | চালু / পূর্ণ / থামানো / বাতিল / শেষ | Stopped: the ledger took it off, with the reason shown |
| Buyer / seller | ক্রেতা / বিক্রেতা | Never told who the other side is |
| Fee slab | স্তর † | Not in use since the commission replaced the fees; not ধাপ, which is the price step |
| Collect, collection (crop from the warehouse) | পণ্য তোলা | As টাকা তোলা is for money. A receipt that is all collected is তুলে নেওয়া |
| Holder (of a receipt) | ধারক | Whoever holds the receipt now |
| What the crop is for: Not Chosen / For Sale / New Loan / Loan Settlement | বেছে নেওয়া হয়নি / বিক্রির জন্য / নতুন ঋণ / ঋণ নিষ্পত্তি | The seller's choice on a new receipt (এই ফসল কীসের জন্য?) |
| Pledged (for a loan) | বন্ধক | A New Loan receipt held for its loan |
| Gate code | গেটের কোড | The 6 digits whoever collects shows at the gate |
| Hand over | হস্তান্তর | What the site's operator does at the gate |
| Dispute | আপত্তি | Raised by the holder or the site: আপত্তি জানান, আপত্তি উঠেছে |
| Settle (a dispute) | নিষ্পত্তি | Done by an admin |
| Lender / partner bank | ঋণদাতা / অংশীদার ব্যাংক | WeGro is a lender too; a bank's page is My Bank (আমার ব্যাংক) |
| Loan, apply, approve, decline | ঋণ, আবেদন, অনুমোদন, প্রত্যাখ্যান | Waiting / running / repaid / defaulted: অপেক্ষমাণ / চলমান / পরিশোধিত / খেলাপি. A seller takes back an application: আবেদন ফিরিয়ে নিন (ফিরিয়ে নেওয়া), not প্রত্যাহার |
| Interest, yearly rate, due date | সুদ, সুদের হার (বছরে %), পরিশোধের তারিখ | |
| Claim on default | খেলাপি দাবি | The lender takes the whole receipt |
| Settle (a loan, with crop) | নিষ্পত্তি | As for a dispute: ঋণ নিষ্পত্তি. Amount owed / still owed: বাকি টাকা / এখনও বাকি |
| Surveillance (the menu section) | নজরদারি | Watching trading for what may need a closer look |
| Alert | সতর্কতা | Raised by a surveillance rule; it only flags, never blocks |
| Rule / threshold | নিয়ম / মাত্রা | A rule is on or off; its thresholds are the figures it checks against |
| Open / closed (an alert) | খোলা / বন্ধ | |
| Nothing wrong / referred for action | কোনো সমস্যা নেই / ব্যবস্থার জন্য পাঠানো হয়েছে | The two outcomes an auditor closes an alert with |
| Ledger | লেজার | The blockchain record |
| Fingerprint (hash) | ফিঙ্গারপ্রিন্ট | |
| Signing key | চাবি | Not কী, which also means "what" |
| Verify / verified | যাচাই / যাচাইকৃত | |
| Withdraw (a permission or role) | প্রত্যাহার | |
| Notification | বিজ্ঞপ্তি † | Not নোটিফিকেশন |
| Sign in | সাইন ইন | |
| Crop in store | গুদামে থাকা ফসল | Kilograms on receipts still held |
| Space used (a site's units holding crop) | ব্যবহৃত জায়গা | |
| Term ends (a receipt's storage term) | মেয়াদ শেষ | |

## Open questions for the reviewer

1. **পেমেন্ট and পরিশোধ** both appear: পেমেন্ট for a buyer's payment as a record (ক্রেতার পেমেন্ট, পেমেন্ট রেফারেন্স), and পরিশোধ for the act of paying ("পরিশোধিত", "পরিশোধের প্রমাণ", বিক্রেতাকে পরিশোধ). Is that split natural, or should one word serve both?
2. **Loanwords:** ড্যাশবোর্ড, ক্যাটালগ, সিস্টেম, অ্যাডমিন and অপারেশনস are kept as office staff say them. Are there Bengali words people would recognise better?
3. **পণ্য তোলা** is used for collecting crop from the warehouse. Traders and warehouse staff may say **মাল খালাস** or **পণ্য খালাস** instead, as at ports. Which would they recognise at once?
4. **ফসলের দর** names the public price pages, though some products may not be crops. Is **পণ্যের দর** or **বাজারদর** (already the signed-in Markets menu) better there?
5. **শেষ দর** stands for both the last trade's price and a day's closing price. Is that clear, or should the close be **সমাপনী দর**, as the stock exchanges say?
6. **সতর্কতা** is used for a surveillance alert. Would office staff say **অ্যালার্ট**, as they may already in English, or is সতর্কতা clear?
7. **বাস্তবায়িত প্রদেয়** stands for Realized Payable. Would Accounts staff say **প্রাপ্ত মূল্য** or keep the English term?
