const express = require('express');
const session = require('express-session');
const cors = require('cors');
const bodyParser = require('body-parser');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 3000;
const sessionSecret = process.env.SESSION_SECRET;
const smtpTransport = process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS
  ? nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  })
  : null;
const { Pool } = require('pg');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const admin = require('firebase-admin');

let firebaseInitialized = false;
try {
  const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || path.join(__dirname, 'firebase-service-account.json');
  if (fs.existsSync(serviceAccountPath)) {
    const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
    firebaseInitialized = true;
    console.log('Firebase Admin SDK initialized successfully for project:', serviceAccount.project_id);
  } else {
    console.warn('Firebase service account file not found at:', serviceAccountPath);
  }
} catch (fbErr) {
  console.warn('Could not initialize Firebase Admin SDK:', fbErr.message);
}

async function sendPushNotificationToAll({ title, body, data = {} }) {
  if (!firebaseInitialized) {
    console.log('[PUSH SKIP] Firebase not initialized');
    return { successCount: 0, failureCount: 0 };
  }
  try {
    const [rows] = await query('SELECT DISTINCT token FROM push_tokens');
    if (!rows || rows.length === 0) {
      console.log('[PUSH] No registered push tokens found');
      return { successCount: 0, failureCount: 0 };
    }
    const tokens = rows.map(r => r.token).filter(Boolean);
    console.log(`[PUSH] Sending message to ${tokens.length} device(s)...`);

    const message = {
      notification: {
        title: String(title),
        body: String(body)
      },
      data: Object.fromEntries(
        Object.entries(data).map(([k, v]) => [k, String(v)])
      ),
      android: {
        priority: 'high',
        notification: {
          sound: 'default',
          channelId: 'cantusok_push_channel',
          icon: 'ic_launcher'
        }
      },
      tokens
    };

    const response = await admin.messaging().sendEachForMulticast(message);
    console.log(`[PUSH RESULT] Success: ${response.successCount}, Failed: ${response.failureCount}`);

    // Clean up expired or unregistered tokens
    if (response.failureCount > 0) {
      const tokensToRemove = [];
      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          const errCode = resp.error && resp.error.code;
          if (errCode === 'messaging/invalid-registration-token' || errCode === 'messaging/registration-token-not-registered') {
            tokensToRemove.push(tokens[idx]);
          }
        }
      });
      if (tokensToRemove.length > 0) {
        for (const badToken of tokensToRemove) {
          try {
            await query('DELETE FROM push_tokens WHERE token = ?', [badToken]);
          } catch (delErr) {
            console.warn('Failed removing bad push token:', delErr.message);
          }
        }
      }
    }
    return { successCount: response.successCount, failureCount: response.failureCount };
  } catch (err) {
    console.error('Error in sendPushNotificationToAll:', err);
    return { successCount: 0, failureCount: 0 };
  }
}


const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadsDir);
  },
  filename: function (req, file, cb) {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const safe = file.originalname.replace(/[^a-zA-Z0-9.\-\_\s]/g, '');
    cb(null, unique + '-' + safe);
  }
});
const upload = multer({ storage: storage, limits: { fileSize: 10 * 1024 * 1024 } }); 
const galleryUpload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|gif|webp)$/i.test(file.mimetype))
});












const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('DATABASE_URL is required. Set it to your PostgreSQL connection string.');
  process.exit(1);
}
if (!sessionSecret) {
  console.error('SESSION_SECRET is required. Set it to a strong random value.');
  process.exit(1);
}

const db = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

async function postgresQuery(sql, values = []) {
  let index = 0;
  const text = sql.replace(/\?/g, () => `$${++index}`);
  const result = await db.query(text, values);
  return [
    result.rows,
    {
      insertId: result.rows[0] && result.rows[0].id,
      affectedRows: result.rowCount
    }
  ];
}

const query = postgresQuery;


const allowedFounders = [
  'Simon Gábor',
  'Barak Antal',
  'Bodnár Róbert',
  'Fodor Ferenc',
  'Czakó Gábor'
];


const defaultOrigins = [
  'http://localhost',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5500',
  'https://cantusokkore.hu',
  'https://www.cantusokkore.hu'
];
const normalizeOrigin = (origin) => origin.trim().replace(/\/+$/, '');
const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(normalizeOrigin).filter(Boolean)
  : defaultOrigins;

const allowAll = process.env.CORS_ALLOW_ALL === '1' || process.env.NODE_ENV !== 'production';

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true); 
    if (allowAll || allowedOrigins.includes(normalizeOrigin(origin))) return callback(null, true);
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true
}));


app.use('/uploads', express.static(path.join(__dirname, 'uploads')));


app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
  next();
});


app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});


app.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, 'login.html'));
});

app.get('/register', (req, res) => {
  res.sendFile(path.join(__dirname, 'register.html'));
});

  
  app.use(express.json({
    verify: (req, res, buf, encoding) => {
      try { req.rawBody = buf && buf.toString(encoding || 'utf8'); } catch (e) { req.rawBody = undefined; }
    }
  }));
  app.use(express.urlencoded({ extended: true, verify: (req, res, buf, encoding) => { try { req.rawBody = buf && buf.toString(encoding || 'utf8'); } catch(e){}} }));


app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    console.error('JSON body parse error:', err && err.stack ? err.stack : err);
    return res.status(400).json({ message: 'Bad JSON payload', error: String(err.message) });
  }
  next(err);
});


app.post('/register', async (req, res) => {
  const { username, password, status, email, emailNotificationsEnabled } = req.body;
  if (!username || !password || !status) return res.status(400).json({ message: 'Hiányzó adatok!' });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) return res.status(400).json({ message: 'Érvénytelen e-mail cím.' });
  if (emailNotificationsEnabled !== undefined && typeof emailNotificationsEnabled !== 'boolean') return res.status(400).json({ message: 'Az e-mail értesítési beállítás érvénytelen.' });
  if (emailNotificationsEnabled === true && !email) return res.status(400).json({ message: 'E-mail értesítés kéréséhez e-mail cím megadása szükséges.' });

  try {
    
    
    if (status === 'Alapító') {
      if (!allowedFounders.includes(username)) {
        return res.status(403).json({ message: 'Csak az Alapítóként megadott személyek választhatják ezt a státuszt.' });
      }
    }

    
    
    const reservedStatuses = ['Cantus Praeses', 'Jegyző'];
    if (reservedStatuses.includes(status)) {
      const [taken] = await query('SELECT id FROM registered_users WHERE status = ? LIMIT 1', [status]);
      if (taken && taken.length > 0) {
        return res.status(403).json({ message: `${status} pozíciót már betöltik.` });
      }
    }
    
    const [rows] = await query('SELECT id FROM registered_users WHERE username = ?', [username]);
    if (rows.length > 0) {
      return res.status(409).json({ message: 'A felhasználónév már foglalt!' });
    }
    
    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(password, salt);
    const normalizedEmail = email ? String(email).trim().toLowerCase() : null;
    await query('INSERT INTO registered_users (username, password, status, email, email_notifications_enabled) VALUES (?, ?, ?, ?, ?)', [
      username,
      hashed,
      status,
      normalizedEmail,
      emailNotificationsEnabled === true
    ]);
    let signupEmailSent = false;
    let signupEmailMessage = normalizedEmail ? 'Az e-mail értesítéshez az SMTP nincs beállítva.' : 'Nincs megadva e-mail cím.';
    if (normalizedEmail && smtpTransport) {
      const sender = process.env.SMTP_FROM || process.env.SMTP_USER;
      try {
        await smtpTransport.sendMail({
          from: sender,
          to: normalizedEmail,
          subject: 'Sikeres regisztráció – Cantusok Köre',
          text: `Szia ${username}!\n\nSikeresen regisztráltál a Cantusok Köre weboldalára.\n\nÜdvözlettel,\nCantusok Köre`
        });
        signupEmailSent = true;
        signupEmailMessage = 'A regisztrációs visszaigazoló e-mail elküldve.';
      } catch (mailError) {
        console.error('Signup confirmation email failed:', mailError);
        signupEmailMessage = 'A regisztráció sikerült, de a visszaigazoló e-mail küldése nem sikerült.';
      }
    }
    res.json({ success: true, signupEmailSent, signupEmailMessage });
  } catch (err) {
    console.error('Error in /register:', err && err.stack ? err.stack : err);
    if (err && err.code === '23505') {
      return res.status(409).json({ message: 'A felhasználónév már foglalt!' });
    }
    res.status(500).json({
      message: 'Adatbázis hiba!',
      error: process.env.NODE_ENV === 'production' ? undefined : String(err && err.message ? err.message : err)
    });
  }
});

let onlineUsers = [];

const onlineUsersLastSeen = {};


app.use(bodyParser.json());
app.use(session({
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000, 
    sameSite: 'lax' 
  }
}));

const requireAllTimeAdminPage = async (req, res, next) => {
  const username = req.session && req.session.user;
  if (!username || !(await userHasRole(username, ['all-time admin']))) {
    return res.status(username ? 403 : 401).send('Nincs jogosultsága ennek az oldalnak az eléréséhez.');
  }
  next();
};

app.get(['/admin', '/admin.html'], requireAllTimeAdminPage, (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});

app.use(express.static(path.join(__dirname)));

app.post('/login', async (req, res) => {
  
  try {
    console.log('/login incoming headers:', JSON.stringify(req.headers));
    
    console.log('/login incoming body keys:', Object.keys(req.body || {}));
    if (req.rawBody) console.log('/login rawBody preview:', req.rawBody.slice(0,200));
  } catch (e) {  }
  const { username, password } = req.body;
  try {
    
    const [rows] = await query(
      'SELECT * FROM registered_users WHERE username = ?',
      [username]
    );
    if (rows.length > 0) {
      
      const user = rows[0];
      const match = await bcrypt.compare(password, user.password);
      if (match) {
        if (user.password_reset_required) {
          delete req.session.user;
          req.session.passwordResetUser = username;
          return res.json({ success: true, requiresPasswordChange: true, username });
        }
        req.session.user = username;
        if (!onlineUsers.includes(username)) onlineUsers.push(username);
        onlineUsersLastSeen[username] = Date.now();
        res.json({ success: true });
      } else {
        res.status(401).json({ success: false, message: 'Hibás felhasználónév vagy jelszó!' });
      }
    } else {
      res.status(401).json({ success: false, message: 'Hibás felhasználónév vagy jelszó!' });
    }
  } catch (err) {
    console.error('Error in /login handler:', err && err.stack ? err.stack : err);
    res.status(500).json({ message: 'Adatbázis hiba!', error: String(err && err.message ? err.message : err) });
  }
});

app.post('/password-reset/complete', async (req, res) => {
  const username = req.session && req.session.passwordResetUser;
  const { password } = req.body || {};
  if (!username) return res.status(401).json({ message: 'A jelszócsere munkamenete lejárt.' });
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ message: 'Az új jelszónak legalább 8 karakteresnek kell lennie.' });
  try {
    const hashed = await bcrypt.hash(password, 10);
    const [, result] = await query('UPDATE registered_users SET password = ?, password_reset_required = FALSE WHERE username = ?', [hashed, username]);
    if (!result || result.affectedRows === 0) return res.status(404).json({ message: 'A felhasználó nem található.' });
    req.session.user = username;
    delete req.session.passwordResetUser;
    res.json({ success: true });
  } catch (err) {
    console.error('Error in /password-reset/complete:', err && err.stack ? err.stack : err);
    res.status(500).json({ message: 'A jelszó mentése nem sikerült.' });
  }
});

app.get('/online-users', async (req, res) => {
  try {
    
    const now = Date.now();
    const timeout = 45 * 1000;
    const active = Object.entries(onlineUsersLastSeen).filter(([u, t]) => (now - t) <= timeout).map(([u]) => u);
    if (active.length === 0) return res.json({ users: [] });
    const placeholders = active.map(() => '?').join(',');
    const [rows] = await query(
      `SELECT username, status FROM registered_users WHERE username IN (${placeholders})`,
      active
    );
    res.json({ users: rows }); 
  } catch (err) {
    console.error(err);
    res.status(500).json({ users: [] });
  }
});


app.post('/online-ping', (req, res) => {
  try {
    const username = req.session && req.session.user;
    if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
    onlineUsersLastSeen[username] = Date.now();
    if (!onlineUsers.includes(username)) onlineUsers.push(username);
    res.json({ success: true });
  } catch (err) {
    console.error('Error in /online-ping', err);
    res.status(500).json({ message: 'Error' });
  }
});


app.post('/online-leave', (req, res) => {
  try {
    const username = req.session && req.session.user;
    if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
    onlineUsers = onlineUsers.filter(u => u !== username);
    try { delete onlineUsersLastSeen[username]; } catch (e) {}
    
    res.json({ success: true });
  } catch (err) {
    console.error('Error in /online-leave', err);
    res.status(500).json({ message: 'Error' });
  }
});

app.post('/push/register-token', async (req, res) => {
  const { token, platform } = req.body || {};
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ message: 'Missing token' });
  }
  const username = (req.session && req.session.user) || null;
  try {
    await query(`
      INSERT INTO push_tokens (token, username, platform, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT (token) DO UPDATE SET
        username = EXCLUDED.username,
        platform = EXCLUDED.platform,
        updated_at = CURRENT_TIMESTAMP
    `, [token, username, platform || 'android']);
    res.json({ success: true });
  } catch (err) {
    console.error('Error registering push token', err);
    res.status(500).json({ message: 'DB error registering token' });
  }
});

app.post('/push/unregister-token', async (req, res) => {
  const { token } = req.body || {};
  if (!token) return res.status(400).json({ message: 'Missing token' });
  try {
    await query('DELETE FROM push_tokens WHERE token = ?', [token]);
    res.json({ success: true });
  } catch (err) {
    console.error('Error unregistering push token', err);
    res.status(500).json({ message: 'DB error' });
  }
});

app.get('/me', (req, res) => {
    if (req.session && req.session.user) {
        
        (async () => {
            try {
        
        const [rows] = await query(
          `SELECT u.status AS user_status, u.email, u.email_notifications_enabled, r.role_name FROM registered_users u LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN roles r ON r.id = ur.role_id WHERE u.username = ?`,
          [req.session.user]
        );
    
    const isAllTimeAdmin = rows.some(r => r.role_name === 'all-time admin');
    
    const explicitRoles = Array.from(new Set(rows.map(r => r.role_name).filter(x => x && x !== 'all-time admin')));
    
    const status = rows.length > 0 ? (rows[0].user_status || null) : null;
    const derivedRoles = [];
    if (status) {
      const s = String(status).trim();
      if (s === 'Cantus Praeses') derivedRoles.push('cantus_praeses');
      if (s === 'Jegyző') derivedRoles.push('jegyzo');
      if (s === 'Alapító') derivedRoles.push('alapito');
      if (s === 'Tag') derivedRoles.push('tag');
    }
    const roles = Array.from(new Set([...explicitRoles, ...derivedRoles]));
    res.json({
      username: req.session.user,
      roles,
      status,
      isAllTimeAdmin,
      hasEmail: Boolean(rows[0]?.email),
      emailNotificationsEnabled: rows[0]?.email_notifications_enabled === true
    });
            } catch (err) {
                console.error('Error fetching roles for /me', err);
        res.json({ username: req.session.user, roles: [], isAllTimeAdmin: false });
            }
        })();
    } else {
        res.status(401).json({ error: 'Not logged in' });
    }
});

app.put('/me/email-preferences', async (req, res) => {
  const username = req.session && req.session.user;
  if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
  const enabled = req.body && req.body.emailNotificationsEnabled;
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ message: 'Az e-mail értesítési beállítás érvénytelen.' });
  }
  try {
    const [rows] = await query(
      'UPDATE registered_users SET email_notifications_enabled = ? WHERE username = ? RETURNING email, email_notifications_enabled',
      [enabled, username]
    );
    if (!rows.length) return res.status(404).json({ message: 'A felhasználó nem található.' });
    res.json({
      success: true,
      hasEmail: Boolean(rows[0].email),
      emailNotificationsEnabled: rows[0].email_notifications_enabled === true
    });
  } catch (err) {
    console.error('Error updating email notification preference:', err);
    res.status(500).json({ message: 'Az e-mail beállítás mentése nem sikerült.' });
  }
});


async function userHasRole(username, requiredRoles = []) {
  if (!username) return false;
  if (!requiredRoles || requiredRoles.length === 0) return false;
  try {
    
    const [isAdminRows] = await query(
      `SELECT 1 FROM roles r JOIN user_roles ur ON ur.role_id = r.id JOIN registered_users u ON u.id = ur.user_id WHERE u.username = ? AND r.role_name = 'all-time admin' LIMIT 1`,
      [username]
    );
    if (isAdminRows.length > 0) return true;

    const [rows] = await query(
      `SELECT r.role_name FROM roles r JOIN user_roles ur ON ur.role_id = r.id JOIN registered_users u ON u.id = ur.user_id WHERE u.username = ? AND r.role_name IN (${requiredRoles.map(()=>'?').join(',')})`,
      [username, ...requiredRoles]
    );
    return rows.length > 0;
  } catch (err) {
    console.error('Error in userHasRole', err);
    return false;
  }
}


const eventVisibilities = new Set(['mindenki', 'tagok_es_tanitvanyok', 'csak_tagok']);
const eventMemberStatuses = new Set(['Tag', 'Jegyző', 'Alapító', 'Cantus Praeses']);
const eventMemberRoles = new Set(['tag', 'jegyzo', 'alapito', 'cantus_praeses']);

function isEventVisibility(value) {
  return eventVisibilities.has(value);
}

function canViewEventVisibility(visibility, user) {
  if (visibility === 'mindenki') return true;
  if (!user) return false;
  if (user.isAllTimeAdmin) return true;
  const isMember = eventMemberStatuses.has(user.status) || user.roles.some((role) => eventMemberRoles.has(role));
  if (visibility === 'csak_tagok') return isMember;
  const isStudent = user.status === 'Tanítvány' || user.roles.some((role) => ['tanitvany', 'tanítvány'].includes(role));
  return visibility === 'tagok_es_tanitvanyok' && (isMember || isStudent);
}

async function getEventVisibilityUser(username) {
  if (!username) return null;
  const [rows] = await query(
    `SELECT u.status, r.role_name FROM registered_users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     WHERE u.username = ?`,
    [username]
  );
  const roles = [...new Set(rows.map((row) => row.role_name).filter(Boolean))];
  return {
    status: rows[0]?.status || null,
    roles,
    isAllTimeAdmin: roles.includes('all-time admin')
  };
}

async function sendEventCreatedEmail(event, visibility) {
  if (!smtpTransport) return { emailSent: false, emailMessage: 'Az e-mail értesítéshez az SMTP nincs beállítva.' };
  try {
    const [rows] = await query(
      `SELECT u.email, u.status, u.email_notifications_enabled, STRING_AGG(r.role_name, ',') AS roles
       FROM registered_users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
       WHERE u.email IS NOT NULL
       GROUP BY u.id, u.email, u.status, u.email_notifications_enabled`
    );
    const recipients = [...new Set(rows
      .filter((row) => typeof row.email === 'string' && row.email.trim() && row.email_notifications_enabled === true && canViewEventVisibility(visibility, {
        status: row.status,
        roles: row.roles ? row.roles.split(',') : [],
        isAllTimeAdmin: row.roles?.split(',').includes('all-time admin')
      }))
      .map((row) => row.email.trim()))];
    if (!recipients.length) return { emailSent: false, emailMessage: 'Nincs e-mail címmel rendelkező címzett a kiválasztott láthatósághoz.' };

    const dateText = new Date(event.date).toLocaleString('hu-HU', {
      timeZone: 'Europe/Budapest',
      dateStyle: 'long',
      timeStyle: 'short'
    });
    const endText = new Date(event.endDate).toLocaleString('hu-HU', {
      timeZone: 'Europe/Budapest',
      dateStyle: 'long',
      timeStyle: 'short'
    });
    const body = [
      `Új esemény: ${event.title}`,
      '',
      `Időpont: ${dateText} – ${endText}`,
      `Helyszín: ${event.location}`,
      event.details ? `\n${event.details}` : '',
      event.link ? `\nTovábbi információ / jelentkezés: ${event.link}` : ''
    ].filter(Boolean).join('\n');
    const sender = process.env.SMTP_FROM || process.env.SMTP_USER;
    await smtpTransport.sendMail({
      from: sender,
      to: sender,
      bcc: recipients,
      subject: `Új esemény: ${event.title}`,
      text: body
    });
    return { emailSent: true, emailMessage: `Értesítés elküldve ${recipients.length} címzettnek.` };
  } catch (err) {
    console.error('New event email failed:', err);
    return { emailSent: false, emailMessage: 'Az esemény létrejött, de az e-mail értesítés küldése nem sikerült.' };
  }
}

let inMemoryEvents = [];

app.get('/events', async (req, res) => {
  try {
    const username = req.session?.user || null;
    const viewer = username ? await getEventVisibilityUser(username) : null;
    const [rows] = await query('SELECT * FROM calendar_events ORDER BY start_date ASC');
    const formatted = (rows || []).map((ev) => ({
      id: ev.id,
      title: ev.title,
      location: ev.location,
      date: ev.start_date,
      endDate: ev.end_date,
      details: ev.description,
      link: ev.link,
      createdBy: ev.created_by,
      visibility: ev.visibility || 'mindenki'
    })).filter((event) => canViewEventVisibility(event.visibility, viewer));
    return res.json({ events: formatted });
  } catch (err) {
    // If table doesn't exist, return inMemoryEvents
    const username = req.session?.user || null;
    try {
      const viewer = username ? await getEventVisibilityUser(username) : null;
      return res.json({ events: inMemoryEvents.filter((event) => canViewEventVisibility(event.visibility || 'mindenki', viewer)) });
    } catch (visibilityError) {
      console.error('Error checking event visibility:', visibilityError);
      return res.status(500).json({ message: 'Az események lekérése nem sikerült.' });
    }
  }
});

app.post('/events', async (req, res) => {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ message: 'Bejelentkezés szükséges' });
  }
  const username = req.session.user;
  const canManage = await userHasRole(username, ['cantus_praeses', 'jegyzo']);
  if (!canManage) {
    return res.status(403).json({ message: 'Nincs jogosultsága eseményt létrehozni' });
  }

  const { title, location, date, startDate, endDate, details, description, link, id } = req.body || {};
  const dateStr = date || startDate;
  if (!title || !location || !dateStr) {
    return res.status(400).json({ message: 'A cím, helyszín és kezdési idő megadása kötelező.' });
  }

  const visibility = String(req.body.visibility || 'mindenki').trim();
  if (!isEventVisibility(visibility)) {
    return res.status(400).json({ message: 'Érvénytelen eseményláthatóság.' });
  }
  const start = new Date(dateStr);
  const end = endDate ? new Date(endDate) : new Date(start.getTime() + 3 * 60 * 60 * 1000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return res.status(400).json({ message: 'Érvényes kezdési és befejezési idő megadása kötelező.' });
  }
  if (end <= start) {
    return res.status(400).json({ message: 'A befejezésnek a kezdés után kell lennie.' });
  }
  const eventId = id || `event-${Date.now()}`;
  const record = {
    id: eventId,
    title: String(title).slice(0, 255),
    location: String(location).slice(0, 255),
    date: start.toISOString(),
    endDate: end.toISOString(),
    details: details || description ? String(details || description).slice(0, 3000) : null,
    link: link ? String(link).slice(0, 500) : null,
    visibility,
    createdBy: username
  };

  try {
    await query(
      'INSERT INTO calendar_events (id, title, location, start_date, end_date, description, link, visibility, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [record.id, record.title, record.location, record.date, record.endDate, record.details, record.link, record.visibility, record.createdBy]
    );
  } catch (dbErr) {
    inMemoryEvents.push(record);
  }

  if (visibility === 'mindenki') {
    const timeStr = start.toLocaleString('hu-HU', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    sendFcmPushToAll(
      `Új esemény: ${record.title}`,
      `${timeStr} · ${record.location}`,
      { type: 'new_event', eventId: record.id }
    ).catch(() => {});
  }

  const email = await sendEventCreatedEmail(record, visibility);
  res.json({ success: true, event: record, ...email });
});

app.put('/events/:id', async (req, res) => {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ message: 'Bejelentkezés szükséges' });
  }
  const username = req.session.user;
  const canManage = await userHasRole(username, ['cantus_praeses', 'jegyzo']);
  if (!canManage) {
    return res.status(403).json({ message: 'Nincs jogosultsága eseményt módosítani' });
  }

  const { title, location, date, startDate, endDate, details, description, link, visibility: submittedVisibility } = req.body || {};
  const dateStr = date || startDate;
  const start = new Date(dateStr);
  const end = endDate ? new Date(endDate) : new Date(start.getTime() + 3 * 60 * 60 * 1000);
  const visibility = String(submittedVisibility || 'mindenki').trim();
  const eventTitle = String(title || '').trim();
  const eventLocation = String(location || '').trim();
  if (!eventTitle || !eventLocation || !dateStr || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return res.status(400).json({ message: 'A cím, helyszín és érvényes kezdési idő megadása kötelező.' });
  }
  if (!isEventVisibility(visibility)) {
    return res.status(400).json({ message: 'Érvénytelen eseményláthatóság.' });
  }
  if (end <= start) {
    return res.status(400).json({ message: 'A befejezésnek a kezdés után kell lennie.' });
  }
  const record = {
    id: req.params.id,
    title: eventTitle.slice(0, 255),
    location: eventLocation.slice(0, 255),
    date: start.toISOString(),
    endDate: end.toISOString(),
    details: details || description ? String(details || description).slice(0, 3000) : null,
    link: link ? String(link).trim().slice(0, 500) : null,
    visibility
  };

  const inMemoryIndex = inMemoryEvents.findIndex((event) => event.id === record.id);
  try {
    const [rows] = await query(
      'UPDATE calendar_events SET title = ?, location = ?, start_date = ?, end_date = ?, description = ?, link = ?, visibility = ? WHERE id = ? RETURNING id, title, location, start_date, end_date, description, link, visibility, created_by',
      [record.title, record.location, record.date, record.endDate, record.details, record.link, record.visibility, record.id]
    );
    if (rows.length === 0) {
      if (inMemoryIndex === -1) return res.status(404).json({ message: 'Az esemény nem található.' });
      inMemoryEvents[inMemoryIndex] = { ...inMemoryEvents[inMemoryIndex], ...record };
      return res.json({ success: true, event: inMemoryEvents[inMemoryIndex] });
    }
    const updated = rows[0];
    return res.json({
      success: true,
      event: {
        id: updated.id,
        title: updated.title,
        location: updated.location,
        date: updated.start_date,
        endDate: updated.end_date,
        details: updated.description,
        link: updated.link,
        visibility: updated.visibility || 'mindenki',
        createdBy: updated.created_by
      }
    });
  } catch (err) {
    if (inMemoryIndex !== -1) {
      inMemoryEvents[inMemoryIndex] = { ...inMemoryEvents[inMemoryIndex], ...record };
      return res.json({ success: true, event: inMemoryEvents[inMemoryIndex] });
    }
    console.error('Error updating calendar event:', err);
    return res.status(500).json({ message: 'Hiba az esemény módosításakor.' });
  }
});

app.delete('/events/:id', async (req, res) => {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ message: 'Bejelentkezés szükséges' });
  }
  const username = req.session.user;
  const canManage = await userHasRole(username, ['cantus_praeses', 'jegyzo']);
  if (!canManage) {
    return res.status(403).json({ message: 'Nincs jogosultsága eseményt törölni' });
  }

  const { id } = req.params;
  try {
    await query('DELETE FROM calendar_events WHERE id = ?', [id]);
  } catch (dbErr) {
    inMemoryEvents = inMemoryEvents.filter((ev) => ev.id !== id);
  }
  res.json({ success: true });
});


app.get('/posts', async (req, res) => {
  try {

    let visibilityClause = "visibility IN ('mindenki')";
    if (req.session && req.session.user) {
      visibilityClause = "visibility IN ('mindenki','tagok_es_tanitvanyok','csak_tagok')";
    }
    const [rows] = await query(`SELECT id, author_username, content, visibility, attachments, created_at FROM posts WHERE ${visibilityClause} ORDER BY created_at DESC LIMIT 50`);

    const parsed = rows.map(r => ({
      ...r,
      attachments: Array.isArray(r.attachments)
        ? r.attachments
        : (r.attachments ? (typeof r.attachments === 'string' ? JSON.parse(r.attachments) : r.attachments) : []),
      poll: r.poll || null
    }));
    res.json({ posts: parsed, currentUser: req.session && req.session.user ? req.session.user : null });
  } catch (err) {
    console.error('Error fetching posts', err);
    res.status(500).json({ posts: [] });
  }
});



app.post('/posts', upload.array('attachments', 5), async (req, res) => {
  const username = req.session && req.session.user;
  if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
  try {
    const allowed = await userHasRole(username, ['cantus_praeses', 'jegyzo']);
    if (!allowed) return res.status(403).json({ message: 'Nincs jogosultsága posztolni' });
    const content = req.body.content;
    const visibility = req.body.visibility || 'mindenki';
    let poll = null;
    if (req.body.poll) {
      try {
        const submittedPoll = typeof req.body.poll === 'string' ? JSON.parse(req.body.poll) : req.body.poll;
        const question = String(submittedPoll.question || '').trim().slice(0, 300);
        const options = Array.isArray(submittedPoll.options)
          ? submittedPoll.options.map(option => String(option).trim().slice(0, 120)).filter(Boolean).slice(0, 6)
          : [];
        if (question && options.length >= 2) {
          poll = { question, options: options.map(text => ({ text, votes: 0 })) };
        }
      } catch (pollError) {
        return res.status(400).json({ message: 'Érvénytelen szavazás' });
      }
    }
    if ((!content || content.trim().length === 0) && !poll && (!req.files || req.files.length === 0)) {
      return res.status(400).json({ message: 'Adj meg tartalmat, képet vagy szavazást' });
    }
    const safe = sanitizeContent(content);
    const filePaths = [];
    if (req.files && req.files.length > 0) {
      for (const f of req.files) {

        filePaths.push('/uploads/' + path.basename(f.path));
      }
    }
    await query('INSERT INTO posts (author_username, content, visibility, attachments, poll) VALUES (?, ?, ?, ?, ?)', [username, safe, visibility, JSON.stringify(filePaths), poll ? JSON.stringify(poll) : null]);

    // Broadcast push notification for new post
    try {
      const snippet = safe ? safe.replace(/<[^>]+>/g, '').trim().slice(0, 100) : 'Új bejegyzés jelent meg!';
      sendPushNotificationToAll({
        title: `Új bejegyzés: ${username}`,
        body: snippet || 'Új bejegyzés jelent meg a Cantusok Köre oldalán.',
        data: { type: 'new_post' }
      }).catch(err => console.warn('Post push send failed:', err));
    } catch (pushErr) {
      console.warn('Post push notification failed:', pushErr);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Error creating post', err);
    res.status(500).json({ message: 'Hiba a poszt létrehozásakor' });
  }
});

app.post('/posts/:id/vote', async (req, res) => {
  const username = req.session && req.session.user;
  if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
  const postId = parseInt(req.params.id, 10);
  const optionIndex = Number.parseInt(req.body.optionIndex, 10);
  if (!postId || !Number.isInteger(optionIndex)) return res.status(400).json({ message: 'Érvénytelen szavazat' });
  try {
    const [rows] = await query('SELECT poll FROM posts WHERE id = ?', [postId]);
    if (rows.length === 0) return res.status(404).json({ message: 'A poszt nem található' });
    const poll = rows[0].poll;
    if (!poll || !Array.isArray(poll.options) || !poll.options[optionIndex]) {
      return res.status(400).json({ message: 'A poszt nem tartalmaz szavazást' });
    }
    poll.options[optionIndex].votes = Number(poll.options[optionIndex].votes || 0) + 1;
    await query('UPDATE posts SET poll = ? WHERE id = ?', [JSON.stringify(poll), postId]);
    res.json({ success: true, poll });
  } catch (err) {
    console.error('Error voting in poll', err);
    res.status(500).json({ message: 'Hiba a szavazás mentésekor' });
  }
});


app.delete('/posts/:id', async (req, res) => {
  const username = req.session && req.session.user;
  if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
  const postId = parseInt(req.params.id, 10);
  if (!postId) return res.status(400).json({ message: 'Érvénytelen azonosító' });
  try {
    const [rows] = await query('SELECT author_username FROM posts WHERE id = ?', [postId]);
    if (rows.length === 0) return res.status(404).json({ message: 'A poszt nem található' });
    const post = rows[0];
    const isAuthor = post.author_username === username;
    const hasRole = await userHasRole(username, ['cantus_praeses', 'jegyzo']);
    if (!isAuthor && !hasRole) return res.status(403).json({ message: 'Nincs jogosultsága törölni' });
    await query('DELETE FROM posts WHERE id = ?', [postId]);
    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting post', err);
    res.status(500).json({ message: 'Hiba a poszt törlésekor' });
  }
});

app.get('/gallery', async (req, res) => {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ message: 'A galéria megtekintéséhez be kell jelentkezni.' });
  }
  try {
    let rows;
    try {
      [rows] = await query('SELECT id, image_url, alt_text, created_at FROM gallery_images WHERE approved = 1 OR approved IS NULL ORDER BY created_at ASC');
    } catch {
      [rows] = await query('SELECT id, image_url, alt_text, created_at FROM gallery_images ORDER BY created_at ASC');
    }
    res.json({ images: rows || [] });
  } catch (err) {
    console.error('Error fetching gallery images', err);
    res.json({ images: [] });
  }
});

app.post('/gallery', galleryUpload.single('image'), async (req, res) => {
  const username = req.session && req.session.user;
  if (!username) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(401).json({ message: 'Nincs bejelentkezve' });
  }
  try {
    const allowed = await userHasRole(username, ['cantus_praeses', 'jegyzo']);
    if (!allowed) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(403).json({ message: 'Nincs jogosultsága képet feltölteni' });
    }
    if (!req.file) return res.status(400).json({ message: 'Kép feltöltése kötelező' });
    const imageUrl = '/uploads/' + path.basename(req.file.path);
    const altText = String(req.body.altText || 'A Cantusok Köre közös fotója').trim().slice(0, 200);
    await query('INSERT INTO gallery_images (image_url, alt_text, uploaded_by) VALUES (?, ?, ?)', [imageUrl, altText, username]);
    res.json({ success: true, image: { image_url: imageUrl, alt_text: altText } });
  } catch (err) {
    if (req.file) fs.unlink(req.file.path, () => {});
    console.error('Error uploading gallery image', err);
    res.status(500).json({ message: 'A kép feltöltése nem sikerült' });
  }
});

app.post('/logout', (req, res) => {
  const username = req.session && req.session.user;
  onlineUsers = onlineUsers.filter(u => u !== username);
  try { delete onlineUsersLastSeen[username]; } catch(e){}
  if (!req.session) return res.json({ success: true });
  req.session.destroy((error) => {
    if (error) return res.status(500).json({ message: 'A kijelentkezés nem sikerült.' });
    res.json({ success: true });
  });
});



app.post('/delete-account', async (req, res) => {
  const username = req.session && req.session.user;
  if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
  try {
    
    const [urows] = await query('SELECT id FROM registered_users WHERE username = ? LIMIT 1', [username]);
    if (urows.length === 0) {
      
      onlineUsers = onlineUsers.filter(u => u !== username);
      req.session.destroy();
      return res.json({ success: true, message: 'Felhasználó nem található, kiléptetve.' });
    }
    const userId = urows[0].id;

    
    await query('DELETE FROM user_roles WHERE user_id = ?', [userId]);

    
    await query('DELETE FROM registered_users WHERE id = ?', [userId]);

    
  onlineUsers = onlineUsers.filter(u => u !== username);
  try { delete onlineUsersLastSeen[username]; } catch(e){}
    req.session.destroy();

    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting account', err);
    res.status(500).json({ message: 'Hiba a fiók törlésekor' });
  }
});



async function ensureSchema() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS registered_users (
        id BIGSERIAL PRIMARY KEY,
        username VARCHAR(100) NOT NULL UNIQUE,
        password VARCHAR(255) NOT NULL,
        password_reset_required BOOLEAN NOT NULL DEFAULT FALSE,
        email VARCHAR(254),
        email_notifications_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        status VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query('ALTER TABLE registered_users ADD COLUMN IF NOT EXISTS password_reset_required BOOLEAN NOT NULL DEFAULT FALSE');
    await query('ALTER TABLE registered_users ADD COLUMN IF NOT EXISTS email VARCHAR(254)');
    await query('ALTER TABLE registered_users ADD COLUMN IF NOT EXISTS email_notifications_enabled BOOLEAN NOT NULL DEFAULT FALSE');
    const [emailPreferenceColumn] = await query(
      `SELECT column_default FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'registered_users'
         AND column_name = 'email_notifications_enabled'`
    );
    if (String(emailPreferenceColumn[0]?.column_default || '').toLowerCase().startsWith('true')) {
      await query('UPDATE registered_users SET email_notifications_enabled = FALSE');
    }
    await query('ALTER TABLE registered_users ALTER COLUMN email_notifications_enabled SET DEFAULT FALSE');
    await query(`
      CREATE TABLE IF NOT EXISTS roles (
        id BIGSERIAL PRIMARY KEY,
        role_name VARCHAR(100) NOT NULL,
        CONSTRAINT ux_role_name UNIQUE (role_name)
      );
    `);
    await query(`
      CREATE TABLE IF NOT EXISTS user_roles (
        user_id BIGINT NOT NULL REFERENCES registered_users(id) ON DELETE CASCADE,
        role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        PRIMARY KEY (user_id, role_id)
      );
    `);
    await query(`
      CREATE TABLE IF NOT EXISTS posts (
        id BIGSERIAL PRIMARY KEY,
        author_username VARCHAR(100) NOT NULL,
        content TEXT NOT NULL,
        visibility VARCHAR(40) NOT NULL DEFAULT 'mindenki'
          CHECK (visibility IN ('mindenki', 'tagok_es_tanitvanyok', 'csak_tagok')),
        attachments JSONB,
        poll JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query('ALTER TABLE posts ADD COLUMN IF NOT EXISTS poll JSONB');
    await query(`
      CREATE TABLE IF NOT EXISTS calendar_events (
        id TEXT PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        location VARCHAR(255) NOT NULL,
        start_date TIMESTAMPTZ NOT NULL,
        end_date TIMESTAMPTZ NOT NULL,
        description TEXT,
        link TEXT,
        created_by VARCHAR(100),
        visibility VARCHAR(40) NOT NULL DEFAULT 'mindenki'
          CHECK (visibility IN ('mindenki', 'tagok_es_tanitvanyok', 'csak_tagok')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query("ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS visibility VARCHAR(40) NOT NULL DEFAULT 'mindenki'");
    await query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'calendar_events_visibility_check'
            AND conrelid = 'calendar_events'::regclass
        ) THEN
          ALTER TABLE calendar_events
            ADD CONSTRAINT calendar_events_visibility_check
            CHECK (visibility IN ('mindenki', 'tagok_es_tanitvanyok', 'csak_tagok'));
        END IF;
      END $$;
    `);
    await query(`
      CREATE TABLE IF NOT EXISTS gallery_images (
        id BIGSERIAL PRIMARY KEY,
        image_url TEXT NOT NULL,
        alt_text VARCHAR(200) NOT NULL DEFAULT 'A Cantusok Köre közös fotója',
        uploaded_by VARCHAR(100) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query(`
      CREATE TABLE IF NOT EXISTS push_tokens (
        token TEXT PRIMARY KEY,
        username VARCHAR(100),
        platform VARCHAR(50) DEFAULT 'android',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query(`
      CREATE TABLE IF NOT EXISTS sent_event_reminders (
        reminder_key TEXT PRIMARY KEY,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query('CREATE INDEX IF NOT EXISTS posts_author_username_idx ON posts (author_username)');
  } catch (err) {
    console.error('Error ensuring schema', err);
    throw err;
  }
}



async function ensureRolesAndAdminUser() {
  try {
    const rolesToEnsure = ['cantus_praeses', 'jegyzo', 'all-time admin'];
    for (const r of rolesToEnsure) {
      await query('INSERT INTO roles (role_name) VALUES (?) ON CONFLICT (role_name) DO NOTHING', [r]);
    }

    
    const adminUsername = process.env.ADMIN_USERNAME;
    const adminPlainPassword = process.env.ADMIN_PASSWORD;
    if (!adminUsername || !adminPlainPassword) {
      throw new Error('ADMIN_USERNAME and ADMIN_PASSWORD are required to bootstrap the all-time admin user.');
    }

    
    const [urows] = await query('SELECT id FROM registered_users WHERE username = ?', [adminUsername]);
    let userId;
    if (urows.length === 0) {
      const salt = await bcrypt.genSalt(10);
      const hashed = await bcrypt.hash(adminPlainPassword, salt);
      const [inserted] = await query('INSERT INTO registered_users (username, password, status) VALUES (?, ?, ?) RETURNING id', [adminUsername, hashed, null]);
      userId = inserted[0].id;
      console.log('Created all-time admin user:', adminUsername);
    } else {
      userId = urows[0].id;
    }

    
    const [rrows] = await query('SELECT id FROM roles WHERE role_name = ?', ['all-time admin']);
    if (rrows.length > 0) {
      const roleId = rrows[0].id;
      await query('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?) ON CONFLICT (user_id, role_id) DO NOTHING', [userId, roleId]);
    }
  } catch (err) {
    console.error('Error ensuring roles/admin user', err);
    throw err;
  }
}

(async () => {
  try {
    await ensureSchema();
    await ensureRolesAndAdminUser();
    const server = app.listen(PORT, () => {
      console.log(`Szerver fut a ${PORT} porton`);
      try {
        const addr = server.address();
        console.log('Server address:', addr);
      } catch (e) {
        console.log('Could not read server.address()', e && e.message);
      }
    });

    // Background push scheduler for calendar events
    // Checks every minute for upcoming events:
    // 1) Previous day at 20:00 (within a 5-minute window)
    // 2) 1 hour before event (within a 5-minute window)
    function getHardcodedAndRecurringEvents() {
      const items = [{
        id: 'szureti-mulatsag-2026',
        date: new Date(2026, 10, 14, 8, 30),
        title: 'Cantusok Köre Szüreti Mulatság',
        location: 'Liget Söröző'
      }];
      // Add recurring Monday Daltanítás
      const now = new Date();
      let d = new Date(now);
      d.setHours(19, 0, 0, 0);
      const daysUntilMonday = (8 - d.getDay()) % 7;
      d.setDate(d.getDate() + daysUntilMonday);
      if (d <= now) d.setDate(d.getDate() + 7);
      for (let i = 0; i < 52; i++) {
        items.push({
          id: `daltanitas-${d.toISOString()}`,
          date: new Date(d),
          title: 'Daltanítás',
          location: 'Liget Söröző'
        });
        d = new Date(d);
        d.setDate(d.getDate() + 7);
        if (d.getMonth() === 11 && d.getDate() === 25) d.setDate(d.getDate() + 7);
      }
      return items;
    }

    async function checkAndSendCalendarPushReminders() {
      if (!firebaseInitialized) return;
      try {
        const events = getHardcodedAndRecurringEvents();
        const now = Date.now();

        for (const ev of events) {
          const evTime = ev.date.getTime();
          if (evTime < now) continue;

          const timeFormatted = ev.date.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
          const locationText = ev.location ? ` Helyszín: ${ev.location}` : '';

          // 1. One hour before: trigger window between 55 and 65 mins before event
          const oneHourBefore = evTime - 60 * 60 * 1000;
          if (now >= oneHourBefore && now <= oneHourBefore + 5 * 60 * 1000) {
            const key = `1h_${ev.id}_${evTime}`;
            const [existing] = await query('SELECT 1 FROM sent_event_reminders WHERE reminder_key = ? LIMIT 1', [key]);
            if (!existing || existing.length === 0) {
              await query('INSERT INTO sent_event_reminders (reminder_key) VALUES (?) ON CONFLICT DO NOTHING', [key]);
              console.log(`[EVENT PUSH] Sending 1-hour-before reminder for ${ev.title}`);
              sendPushNotificationToAll({
                title: `Hamarosan kezdődik: ${ev.title}`,
                body: `1 óra múlva (${timeFormatted}) kezdődik!${locationText}`,
                data: { type: 'event_reminder', eventId: ev.id }
              }).catch(e => console.warn('1h event push error:', e));
            }
          }

          // 2. Previous day at 20:00: trigger window between 20:00 and 20:05 on the previous day
          const prevDay20 = new Date(evTime);
          prevDay20.setDate(prevDay20.getDate() - 1);
          prevDay20.setHours(20, 0, 0, 0);
          const prevDayTime = prevDay20.getTime();
          if (now >= prevDayTime && now <= prevDayTime + 5 * 60 * 1000) {
            const key = `prev20_${ev.id}_${evTime}`;
            const [existing] = await query('SELECT 1 FROM sent_event_reminders WHERE reminder_key = ? LIMIT 1', [key]);
            if (!existing || existing.length === 0) {
              await query('INSERT INTO sent_event_reminders (reminder_key) VALUES (?) ON CONFLICT DO NOTHING', [key]);
              console.log(`[EVENT PUSH] Sending previous-day 20:00 reminder for ${ev.title}`);
              sendPushNotificationToAll({
                title: `Holnapi esemény: ${ev.title}`,
                body: `Holnap ${timeFormatted}-kor kezdődik.${locationText}`,
                data: { type: 'event_reminder', eventId: ev.id }
              }).catch(e => console.warn('prev-day event push error:', e));
            }
          }
        }
      } catch (err) {
        console.error('Error checking calendar push reminders:', err);
      }
    }

    setInterval(checkAndSendCalendarPushReminders, 60 * 1000);
    // Run an initial check after 5 seconds
    setTimeout(checkAndSendCalendarPushReminders, 5000);
  } catch (err) {
    console.error('Failed to start server due to schema/role error', err);
    process.exit(1);
  }
})();



app.get('/debug/db-tables', async (req, res) => {
  try {
    const [rows] = await query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'");
    res.json({ tables: rows.map(r => r.table_name) });
  } catch (err) {
    console.error('Error in /debug/db-tables', err && err.stack ? err.stack : err);
    res.status(500).json({ message: 'DB error', error: String(err && err.message ? err.message : err) });
  }
});


app.get('/reserved-statuses', async (req, res) => {
  try {
    const reserved = ['Cantus Praeses', 'Jegyző'];
    
    const [rows] = await query(
      "SELECT DISTINCT TRIM(status) AS status FROM registered_users WHERE TRIM(status) IN (?, ?)",
      reserved
    );
    const taken = rows.map(r => r.status).filter(Boolean);
    res.json({ taken });
  } catch (err) {
    console.error('Error in /reserved-statuses', err);
    res.status(500).json({ taken: [], error: String(err && err.message ? err.message : err) });
  }
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err && err.stack ? err.stack : err);
});


app.use((err, req, res, next) => {
  console.error('Unhandled error middleware:', err && err.stack ? err.stack : err);
  if (res.headersSent) return next(err);
  res.status(500).json({ message: 'Internal server error', error: String(err && err.message ? err.message : err) });
});


app.get('/admin/users', async (req, res) => {
  try {
    const username = req.session && req.session.user;
    console.log('/admin/users called; session user:', username);
    if (!username) {
      console.log('/admin/users - no session user (not logged in)');
      return res.status(401).json({ message: 'Nincs bejelentkezve' });
    }
    const allowed = await userHasRole(username, ['all-time admin']);
    console.log('/admin/users - userHasRole(all-time admin) =>', allowed);
    if (!allowed) {
      console.log(`/admin/users - access denied for ${username}`);
      return res.status(403).json({ message: 'Nincs jogosultsága' });
    }

    const [rows] = await query(
      `SELECT u.id, u.username, u.email, u.status, STRING_AGG(r.role_name, ',') AS roles
       FROM registered_users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
       GROUP BY u.id`);
    const users = rows.map(r => ({ id: r.id, username: r.username, email: r.email, status: r.status, roles: r.roles ? r.roles.split(',') : [] }));
    res.json({ users });
  } catch (err) {
    console.error('Error in /admin/users', err && err.stack ? err.stack : err);
    res.status(500).json({ message: 'DB error', error: String(err && err.message ? err.message : err) });
  }
});

app.delete('/admin/users/:id', async (req, res) => {
  try {
    const username = req.session && req.session.user;
    if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
    if (!(await userHasRole(username, ['all-time admin']))) return res.status(403).json({ message: 'Nincs jogosultsága' });
    const userId = parseInt(req.params.id, 10);
    if (!Number.isInteger(userId) || userId < 1) return res.status(400).json({ message: 'Érvénytelen id' });
    const [targetRows] = await query('SELECT username FROM registered_users WHERE id = ?', [userId]);
    if (!targetRows.length) return res.status(404).json({ message: 'A felhasználó nem található.' });
    if (targetRows[0].username === username) return res.status(400).json({ message: 'A saját aktív admin fiókja innen nem törölhető.' });
    if (await userHasRole(targetRows[0].username, ['all-time admin'])) return res.status(403).json({ message: 'All-time admin fiók nem törölhető innen.' });
    await query('DELETE FROM user_roles WHERE user_id = ?', [userId]);
    const [, result] = await query('DELETE FROM registered_users WHERE id = ?', [userId]);
    if (!result || result.affectedRows === 0) return res.status(404).json({ message: 'A felhasználó nem található.' });
    onlineUsers = onlineUsers.filter((onlineUsername) => onlineUsername !== targetRows[0].username);
    delete onlineUsersLastSeen[targetRows[0].username];
    res.json({ success: true });
  } catch (err) {
    console.error('Error in DELETE /admin/users/:id', err && err.stack ? err.stack : err);
    res.status(500).json({ message: 'A fiók törlése nem sikerült.' });
  }
});

app.post('/admin/users/:id/reset-password', async (req, res) => {
  try {
    const username = req.session && req.session.user;
    if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
    if (!(await userHasRole(username, ['all-time admin']))) return res.status(403).json({ message: 'Nincs jogosultsága' });
    const userId = parseInt(req.params.id, 10);
    if (!Number.isInteger(userId) || userId < 1) return res.status(400).json({ message: 'Érvénytelen id' });
    const temporaryPassword = crypto.randomBytes(9).toString('base64url');
    const hashed = await bcrypt.hash(temporaryPassword, 10);
    const [, result] = await query('UPDATE registered_users SET password = ?, password_reset_required = TRUE WHERE id = ?', [hashed, userId]);
    if (!result || result.affectedRows === 0) return res.status(404).json({ message: 'A felhasználó nem található.' });
    const [userRows] = await query('SELECT username, email FROM registered_users WHERE id = ?', [userId]);
    const resetUser = userRows[0];
    if (smtpTransport && resetUser.email) {
      try {
        await smtpTransport.sendMail({
          from: process.env.SMTP_FROM || process.env.SMTP_USER,
          to: resetUser.email,
          subject: 'Cantusok Köre – ideiglenes jelszó',
          text: `Szia ${resetUser.username}!\n\nAz adminisztrátor visszaállította a jelszavadat.\n\nIdeiglenes jelszó: ${temporaryPassword}\n\nA bejelentkezés után kötelező új jelszót beállítanod.`
        });
        return res.json({ success: true, emailSent: true });
      } catch (mailError) {
        console.error('Password reset email failed:', mailError && mailError.stack ? mailError.stack : mailError);
        return res.json({ success: true, emailSent: false, temporaryPassword, message: 'Az e-mail küldése nem sikerült, használd az ideiglenes jelszót.' });
      }
    }
    res.json({ success: true, emailSent: false, temporaryPassword, message: resetUser.email ? 'SMTP nincs beállítva.' : 'Ehhez a fiókhoz nincs e-mail cím mentve.' });
  } catch (err) {
    console.error('Error in POST /admin/users/:id/reset-password:', err && err.stack ? err.stack : err);
    res.status(500).json({ message: 'A jelszó visszaállítása nem sikerült.' });
  }
});

app.post('/admin/users/:id/email', async (req, res) => {
  try {
    const username = req.session && req.session.user;
    if (!username) return res.status(401).json({ message: 'Nincs bejelentkezve' });
    if (!(await userHasRole(username, ['all-time admin']))) return res.status(403).json({ message: 'Nincs jogosultsága' });
    const userId = parseInt(req.params.id, 10);
    const email = String(req.body && req.body.email || '').trim().toLowerCase();
    if (!Number.isInteger(userId) || userId < 1 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return res.status(400).json({ message: 'Érvénytelen adat.' });
    const [, result] = await query('UPDATE registered_users SET email = ? WHERE id = ?', [email || null, userId]);
    if (!result || result.affectedRows === 0) return res.status(404).json({ message: 'A felhasználó nem található.' });
    res.json({ success: true });
  } catch (err) {
    console.error('Error in POST /admin/users/:id/email:', err && err.stack ? err.stack : err);
    res.status(500).json({ message: 'Az e-mail cím mentése nem sikerült.' });
  }
});


app.post('/admin/users/:id/status', async (req, res) => {
  try {
    const username = req.session && req.session.user;
    console.log('/admin/users/:id/status called by', username, 'for id', req.params.id, 'body', req.body);
    if (!username) {
      console.log('/admin/users/:id/status - not logged in');
      return res.status(401).json({ message: 'Nincs bejelentkezve' });
    }
    const allowed = await userHasRole(username, ['all-time admin']);
    console.log('/admin/users/:id/status - userHasRole(all-time admin) =>', allowed);
    if (!allowed) {
      console.log(`/admin/users/:id/status - access denied for ${username}`);
      return res.status(403).json({ message: 'Nincs jogosultsága' });
    }
    const userId = parseInt(req.params.id, 10);
    const { status } = req.body;
    if (!userId) return res.status(400).json({ message: 'Érvénytelen id' });
    await query('UPDATE registered_users SET status = ? WHERE id = ?', [status || null, userId]);
    res.json({ success: true });
  } catch (err) {
    console.error('Error in POST /admin/users/:id/status', err && err.stack ? err.stack : err);
    res.status(500).json({ message: 'DB error', error: String(err && err.message ? err.message : err) });
  }
});


app.post('/admin/users/:id/roles', async (req, res) => {
  try {
    const username = req.session && req.session.user;
    console.log('/admin/users/:id/roles called by', username, 'for id', req.params.id, 'body', req.body);
    if (!username) {
      console.log('/admin/users/:id/roles - not logged in');
      return res.status(401).json({ message: 'Nincs bejelentkezve' });
    }
    const allowed = await userHasRole(username, ['all-time admin']);
    console.log('/admin/users/:id/roles - userHasRole(all-time admin) =>', allowed);
    if (!allowed) {
      console.log(`/admin/users/:id/roles - access denied for ${username}`);
      return res.status(403).json({ message: 'Nincs jogosultsága' });
    }
    const userId = parseInt(req.params.id, 10);
    const { role, action } = req.body; 
    if (!userId || !role || !action) return res.status(400).json({ message: 'Hiányzó adatok' });

    
    const [rrows] = await query('SELECT id FROM roles WHERE role_name = ?', [role]);
    let roleId;
    if (rrows.length === 0) {
      const [ins] = await query('INSERT INTO roles (role_name) VALUES (?) RETURNING id', [role]);
      roleId = ins[0].id;
    } else roleId = rrows[0].id;

    if (action === 'add') {
      await query('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?) ON CONFLICT (user_id, role_id) DO NOTHING', [userId, roleId]);
    } else if (action === 'remove') {
      await query('DELETE FROM user_roles WHERE user_id = ? AND role_id = ?', [userId, roleId]);
    } else return res.status(400).json({ message: 'Érvénytelen művelet' });

    res.json({ success: true });
  } catch (err) {
    console.error('Error in POST /admin/users/:id/roles', err && err.stack ? err.stack : err);
    res.status(500).json({ message: 'DB error', error: String(err && err.message ? err.message : err) });
  }
});


app.get('/admin/debug', async (req, res) => {
  try {
    const sessionUser = req.session && req.session.user;
    console.log('/admin/debug called; session user:', sessionUser);
    const isAdmin = sessionUser ? await userHasRole(sessionUser, ['all-time admin']) : false;
    res.json({ sessionUser, isAllTimeAdmin: !!isAdmin });
  } catch (err) {
    console.error('Error in /admin/debug', err && err.stack ? err.stack : err);
    res.status(500).json({ error: String(err && err.message ? err.message : err) });
  }
});