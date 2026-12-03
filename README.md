# Cantusok Köre

A Cantusok Köre baráti társaság weboldala és Android alkalmazása.

- Weboldal: [cantusokkore.hu](https://cantusokkore.hu)
- Android alkalmazás azonosító: `hu.cantusokkore.app`

## Funkciók

- **Hírfal** – bejegyzések képekkel és szavazásokkal. Posztolni a Cantus Praeses és a Jegyző tud.
- **Eseménynaptár** – a heti daltanítások és a közösségi események egy helyen, Google Naptárba menthetően.
- **Daloskönyv** – beépített PDF olvasó lapozással, nagyítással, dalcím-keresővel és teljes képernyős móddal.
- **Nótarulett** – véletlenszerű nótaválasztó az összejövetelekre.
- **Fotógaléria** – a tagok képeket tölthetnek fel, amelyek adminisztrátori jóváhagyás után jelennek meg. Képek a közös Google Drive mappából is importálhatók.
- **Felhasználók és jogosultságok** – regisztráció, bejelentkezés, szerepkörök (`all-time admin`, `cantus_praeses`, `jegyzo`, `tag`) és az éppen online tagok listája.
- **Értesítések (Android)** – push értesítés új bejegyzésről és új eseményről, valamint emlékeztető az esemény előtti este 20:00-kor és egy órával a kezdés előtt.

## Felépítés

| Rész | Technológia |
| --- | --- |
| Frontend | HTML, CSS, JavaScript, PDF.js |
| API | Supabase Edge Function (`supabase/functions/api/index.ts`) |
| Helyi / saját szerver | Node.js + Express (`server.js`) |
| Adatbázis | PostgreSQL (Supabase) |
| Mobilalkalmazás | Capacitor (Android) |
| Push értesítések | Firebase Cloud Messaging |

A weboldalt a GitHub Pages szolgálja ki, az API a Supabase-en fut. Az API címe az [`api-config.js`](./api-config.js) fájlban van beállítva.

## Helyi fejlesztés

Szükséges: Node.js és egy PostgreSQL adatbázis.

```powershell
npm install

$env:DATABASE_URL = 'postgresql://felhasznalo:jelszo@host:5432/adatbazis?sslmode=require'
$env:SESSION_SECRET = '<hosszú, véletlenszerű szöveg>'
$env:ADMIN_USERNAME = '<admin felhasználónév>'
$env:ADMIN_PASSWORD = '<erős jelszó>'

npm start
```

Az Express szerver induláskor létrehozza a szükséges táblákat és szerepköröket. Ha a megadott admin felhasználó már létezik, a szerver nem írja felül, csak biztosítja a jogosultságát.

Valódi jelszót, kulcsot vagy `.env` fájlt soha ne tegyél fel a repóba.

## Android alkalmazás

```powershell
npm run build       # webes fájlok előkészítése a www/ mappába
npm run cap:sync    # szinkronizálás az Android projekttel
npm run build:apk   # debug APK fordítása
npm run cap:open    # megnyitás Android Studióban
```

Az elkészült APK helye: `android/app/build/outputs/apk/debug/cantusokkore.apk`

Ha az `android/` mappa hiányzik (például új gépen), először hozd létre:

```powershell
npx cap add android
npm run cap:sync
```

A push értesítésekhez a Firebase konzolból letöltött `google-services.json` fájlnak az `android/app/` mappában kell lennie.

## Supabase API telepítése

1. Hozz létre egy nyilvános `uploads` nevű Storage bucketet.
2. Futtasd le a [`supabase/migrations`](./supabase/migrations) mappában lévő SQL fájlokat a Supabase SQL Editorban.
   Az e-mailes eseményértesítések alapértelmezésben ki vannak kapcsolva; a migráció a meglévő fiókoknál is kikapcsolja őket, ezért a felhasználóknak újra fel kell iratkozniuk a fiókbeállításoknál.
3. Állítsd be a titkos változókat:

   ```powershell
   supabase login
   supabase link --project-ref <project-ref>

   supabase secrets set PROJECT_URL=https://<project-ref>.supabase.co
   supabase secrets set SECRET_KEY=<service role kulcs>
   supabase secrets set SESSION_SECRET=<hosszú, véletlenszerű szöveg>
   supabase secrets set CORS_ORIGINS=https://cantusokkore.hu,https://www.cantusokkore.hu
   supabase secrets set FIREBASE_SERVICE_ACCOUNT=<Firebase service account JSON>
   ```

4. Telepítsd a függvényt:

   ```powershell
   supabase functions deploy api
   ```

5. Ellenőrzés:

   ```powershell
   curl.exe https://<project-ref>.supabase.co/functions/v1/api/health
   ```

6. E-mail értesítés tesztelése: jelentkezz be az all-time admin fiókkal, majd az [admin felületen](./admin.html) válaszd a „Teszt esemény e-mail küldése” gombot. A teszt csak a bejelentkezett adminisztrátori fiókhoz mentett címre küld levelet, és nem hoz létre naptáreseményt.

A `main` ágra feltöltött, `supabase/functions/` mappát érintő változásokat a GitHub Actions automatikusan telepíti. Ehhez a repó beállításaiban (**Settings → Secrets and variables → Actions**) meg kell adni a `SUPABASE_ACCESS_TOKEN` és `SUPABASE_PROJECT_REF` értékeket.

A [`supabase/config.toml`](./supabase/config.toml) kikapcsolja a Supabase JWT ellenőrzését, mert az API saját, `HttpOnly` sütis bejelentkezést használ.

### Opcionális beállítások

**E-mail értesítések és jelszó-visszaállítás (SMTP):**

Az esemény létrehozásakor a rendszer a kiválasztott láthatóságnak megfelelő, e-mail címmel rendelkező felhasználóknak is értesítést küld.
Helyi Express futtatásnál ugyanezeket az `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` és `SMTP_FROM` értékeket környezeti változóként kell beállítani.

```powershell
supabase secrets set SMTP_HOST=<smtp szerver>
supabase secrets set SMTP_PORT=587
supabase secrets set SMTP_SECURE=false
supabase secrets set SMTP_USER=<felhasználónév>
supabase secrets set SMTP_PASS=<jelszó vagy alkalmazásjelszó>
supabase secrets set SMTP_FROM=<feladó címe>
```

Gmail esetén alkalmazásjelszót kell használni, nem a fiók normál jelszavát.

**Képimport Google Drive-ból:**

1. A Google Cloudban kapcsold be a Google Drive API-t, és hozz létre egy service accountot.
2. Oszd meg a képeket tartalmazó mappát a service account e-mail címével (megtekintő jogosultsággal).
3. Állítsd be a változókat:

   ```powershell
   supabase secrets set GOOGLE_DRIVE_FOLDER_ID=<a mappa azonosítója az URL-ből>
   supabase secrets set GOOGLE_SERVICE_ACCOUNT_JSON=<service account JSON>
   ```

Az importált képek csak adminisztrátori jóváhagyás után jelennek meg a galériában.

## Licenc

© 2026 Cantusok Köre. Minden jog fenntartva.
