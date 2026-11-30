# Attendance Desk (online version)

A website anyone can open with an internet connection. Students log in with their Student ID
and see their attendance. The admin logs in with an email and password and runs the check-in desk.

Files: `index.html`, `app.js`, `config.js` (the website) and `schema.sql` (the database).
Setup takes about 15 minutes and costs nothing.

## 1. Create the database (Supabase)
1. Go to https://supabase.com, sign up, and choose **New project**. Pick any name and a database
   password (save it somewhere), and choose the region closest to you (for the Philippines, Singapore).
2. When the project is ready, open **SQL Editor > New query**, paste the whole of `schema.sql`, and press **Run**.
   You should see "Success. No rows returned."

## 2. Create the admin login
1. Open **Authentication > Users > Add user > Create new user**.
2. Enter the admin's email and a strong password. Tick **Auto Confirm User**.
3. IMPORTANT: open **Authentication > Sign In / Providers** (or "Providers > Email") and turn OFF
   **Allow new users to sign up**. Every logged-in user counts as an admin, so nobody else may create accounts.

## 3. Connect the website to the database
1. Open **Project Settings > API**.
2. Copy the **Project URL** and the **anon public** key into `config.js`.
   Never use the `service_role` key.

## 4. Put the website online (pick one, all free)
- **Netlify Drop (easiest):** go to https://app.netlify.com/drop and drag this whole folder onto the page.
  You get a web address like `https://something.netlify.app`. You can rename it in Site settings.
- **GitHub Pages:** upload the 3 website files to a new GitHub repository, then
  Settings > Pages > Deploy from branch > main.
- **Cloudflare Pages:** create a project and upload the folder.

Open the web address on your phone and your computer to confirm it works.

## 5. First use
1. Open the site, choose **Admin**, and log in with the email and password from step 2.
2. Open **Class roster** and upload your CSV from Google Sheets. Confirm the ID, Name and Section columns
   in the picker. A PIN column is optional (see below).
3. Open **Activity settings** and set the activity name, date, start time and grace period.
4. Students open the same web address, choose **Student**, and type their Student ID.

## How it behaves
- **Check in:** type or scan an ID on the admin screen. Present if on time (start time + grace period), otherwise Late.
- **Check out:** scan the same ID again more than 1 minute later to record the time out.
- **New activity:** Activity settings > Start a new activity. Past activities stay in each student's history.
- The admin roll refreshes every few seconds, so several devices can show the same roll.

## Security notes (please read)
- Students are not database users. They can only call three limited database functions, so the public key
  cannot read the roster or anyone else's attendance.
- A student ID alone is easy to guess. For privacy, add a **PIN** column to your CSV. Students with a PIN
  must enter it to log in. PINs are stored as plain text, so use simple numbers, not real passwords.
- Use a strong admin password. Anyone with the admin login can change every record.
- Free Supabase projects pause after about a week with no activity. Open the Supabase dashboard and
  press **Restore** if the site says it cannot reach the database.
- Back up regularly: use **Export CSV** after each activity.
