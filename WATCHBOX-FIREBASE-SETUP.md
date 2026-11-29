# Setting up sync for The Watch Box (Firebase)

About 15 minutes, all done in your web browser. It's free (Firebase's "Spark" plan) and you don't need a credit card. This is a **separate** project from your Home & Life app, so the two never share a database.

When you're done, send me the block of settings from **step 3**. Those settings aren't secret — they only tell the app which project to use.

---

## 1. Create the project
1. Go to **https://console.firebase.google.com** and sign in with your Google account.
2. Click **Create a project** (or **Add project**).
3. Name it `watch-box`, and click **Continue**.
4. When asked about **Google Analytics**, switch it **off** (not needed), then **Create project**.
5. Wait for "Your new project is ready", then **Continue**.

## 2. Turn on sign-in
1. Left menu, under **Security › Authentication**, click **Get started**.
2. Under **Sign-in method**, click **Email/Password**, switch on the first **Enable** toggle (leave "Email link" off), **Save**.
3. Click **Add new provider › Google**, switch **Enable** on, pick your email as the **support email**, **Save**.
4. Open the **Settings** tab → **Authorised domains** → **Add domain**, and add:

   ```
   thewatchboxguy.github.io
   ```
   (`localhost` is already there so I can test on the computer.)

## 3. Register the app and copy its settings
1. **Settings › Project settings** (near the top of the left menu).
2. Scroll to **Your apps** and click the **`</>`** (Web) icon.
3. Nickname: `The Watch Box`. Leave "Firebase Hosting" **unticked**, then **Register app**.
4. You'll see a block of code with `const firebaseConfig = { apiKey: "...", authDomain: "...", ... }`.
   **Copy just the part inside the curly brackets `{ ... }` and send it to me.**
5. Click **Continue to console**.

## 4. Create the database
1. Left menu: **Databases and storage › Firestore**, then **Create database**. If it asks for an edition, pick **Standard**.
2. Location: pick **europe-west2 (London)** or **eur3 (europe-west)**. This can't be changed later.
3. Choose **Start in production mode**, **Create**.

## 5. Lock it down (important)
1. In Firestore Database, open the **Rules** tab.
2. Delete everything in the box and paste this:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // Each person can only read and write their own watches.
    match /users/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

3. Click **Publish**.

That's it. Every person who signs in gets their own private space, and nobody can read or change anybody else's collection. As the project owner you can still see everything in the Firebase console.

---

### Good to know
- **Free limits:** about 50,000 reads and 20,000 saves a day — far more than you'll use.
- **Signing in on an iPhone home-screen app:** email + password is the most reliable there. "Continue with Google" works best in the browser and on the computer.
- **Forgot password:** the sign-in screen has a "Forgot password?" link; Firebase emails a reset link.
- **No signal:** the app keeps working and changes sync once you're back online.
- **Photos:** watch photos are stored with each watch. Your uploads are already shrunk, so they fit comfortably; a single enormous pasted image is the only thing that could be too big to sync.
