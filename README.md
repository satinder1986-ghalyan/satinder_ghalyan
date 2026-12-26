# Anita Godown — Room Rent Manager (Standalone)

Yeh **100% separate software package** hai — apne **alag Supabase project** aur **alag GitHub repository** ke liye ready.

## Step 1: Naya Supabase Project Setup
1. [Supabase](https://supabase.com) par ek **New Project** banayein.
2. Left menu me **SQL Editor** kholein aur `sql/RENT_MANAGER_MIGRATION.sql` ka poora code paste karke **Run** karein.
3. **Project Settings -> API** me jayein aur **Project URL** + **anon public key** copy karein.
4. Is folder ki [`config.js`](config.js) file kholkar `url` aur `anonKey` ki jagah apni nayi Supabase details paste karke save karein.

## Step 2: Nayi GitHub Repository Setup
1. GitHub par ek **New Repository** banayein (e.g. `anita-godown-rent`).
2. Is `anita-godown-rent` folder ke **andar ki saari files** (`index.html`, `config.js`, `date-dmy.js`, `caps-input.js`, `sarv-qr.js`, `no-login.js`, `manifest.json`, `manifest.webmanifest`, `sw.js`, `icons/`, `sql/`, `README.md`) us nayi GitHub repo ke root me upload/push karein.
3. Repo ke **Settings -> Pages** me jayein -> Branch `main` / `/ (root)` select karke **Save** karein.
4. Aapka alag Room Rent software live URL par chalne lagega!

- **Default Owner PIN:** `1986` (App khol kar **Settings** me badal sakte hain)
- **Default Electricity Rate:** `₹8 / unit` (Global + Room-wise changeable)
- **UPI ID:** App ke **Settings -> Owner UPI ID** me daal kar Save karein (har room ke bill par automatic Dynamic QR banega).
