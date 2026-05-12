const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs-extra');
const bodyParser = require('body-parser');
const session = require('express-session');
const nodemailer = require('nodemailer');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Email Transporter Configuration
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
    }
});

// Ensure upload directories exist
const uploadDirs = ['uploads/thumbnails', 'uploads/templates', 'uploads/qr', 'data'];
uploadDirs.forEach(dir => {
    fs.ensureDirSync(path.join(__dirname, dir));
});

// Middleware
app.set('view engine', 'ejs');
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(session({
    secret: 'codex-secret-key',
    resave: false,
    saveUninitialized: true
}));

// Storage configuration for Multer
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        if (file.fieldname === 'thumbnail') {
            cb(null, 'uploads/thumbnails');
        } else if (file.fieldname === 'file') {
            cb(null, 'uploads/templates');
        } else if (file.fieldname === 'qrImage') {
            cb(null, 'uploads/qr');
        }
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + path.extname(file.originalname));
    }
});
const upload = multer({ storage });

// Helper to read/write templates
const DATA_FILE = path.join(__dirname, 'data', 'templates.json');
async function getTemplates() {
    try {
        const data = await fs.readJson(DATA_FILE);
        return data;
    } catch (err) {
        return [];
    }
}
async function saveTemplates(templates) {
    await fs.writeJson(DATA_FILE, templates, { spaces: 2 });
}

const SETTINGS_FILE = path.join(__dirname, 'data', 'settings.json');

async function getSettings() {
    try { return await fs.readJson(SETTINGS_FILE); }
    catch (err) { return { upiId: "admin@upi", name: "Admin" }; }
}

async function saveSettings(settings) {
    await fs.writeJson(SETTINGS_FILE, settings, { spaces: 2 });
}

// Temporary storage for OTP
let currentOTP = null;
let adminEmail = null;

// Routes
app.get('/', async (req, res) => {
    res.render('index', { admin: req.session.isAdmin, user: req.session.isUser });
});

app.get('/templates', async (req, res) => {
    let templates = await getTemplates();
    const search = req.query.search || '';

    if (search) {
        const query = search.toLowerCase();
        templates = templates.filter(t => 
            t.title.toLowerCase().includes(query) || 
            t.description.toLowerCase().includes(query) || 
            (t.category && t.category.toLowerCase().includes(query))
        );
    }
    
    res.render('templates', { templates, admin: req.session.isAdmin, user: req.session.isUser, search });
});

app.get('/template/:id', async (req, res) => {
    const templates = await getTemplates();
    const template = templates.find(t => t.id === req.params.id);
    if (!template) return res.status(404).send('Template not found');
    res.render('detail', { template, admin: req.session.isAdmin, user: req.session.isUser });
});

app.get('/preview/:id', async (req, res) => {
    // Security: Only allow preview if the request comes from our own site
    const referer = req.get('Referer');
    const host = req.get('host');

    if (!referer || !referer.includes(host)) {
        return res.redirect('/templates'); // Redirect if accessed directly or shared
    }

    const templates = await getTemplates();
    const template = templates.find(t => t.id === req.params.id);
    if (!template) return res.status(404).send('Template not found');
    res.render('preview', { template });
});

// Admin Routes
app.get('/admin/login', (req, res) => {
    res.render('admin-login');
});

app.post('/admin/login', (req, res) => {
    const { password } = req.body;
    if (password === 'admin123') { // Step 1: Password Check
        res.render('admin-email');
    } else {
        res.render('admin-login', { error: 'Invalid Access Key' });
    }
});

app.get('/login', (req, res) => {
    res.render('login');
});

app.post('/login', (req, res) => {
    const { email, password } = req.body;
    // In a real app, you would verify this against a database
    if (email && password) {
        req.session.isUser = true; // Use boolean for normal users
        res.redirect('/');
    } else {
        res.render('login', { error: 'Please enter both email and password' });
    }
});

app.post('/admin/send-otp', async (req, res) => {
    const { email } = req.body;
    if (email) {
        // Step 2: Generate 4-digit OTP after password success
        currentOTP = Math.floor(1000 + Math.random() * 9000).toString();
        adminEmail = email;

        // Email Options
        const mailOptions = {
            from: process.env.EMAIL_USER,
            to: email,
            subject: 'Your Codex Store Access Code',
            text: `Your 4-digit security code is: ${currentOTP}. Please use this to verify your session.`
        };

        try {
            await transporter.sendMail(mailOptions);
            console.log(`[SECURITY] OTP sent to ${email}`);
            res.render('admin-otp', { email });
        } catch (error) {
            console.error('Email Error:', error);
            res.render('admin-email', { error: 'Failed to send email. Check your .env credentials.' });
        }
    } else {
        res.render('admin-email', { error: 'Please enter an email' });
    }
});

app.post('/admin/verify-otp', (req, res) => {
    const { otp } = req.body;
    if (otp === currentOTP) {
        // Step 3: Final Verification Success
        req.session.isAdmin = true;
        currentOTP = null;
        res.redirect('/admin/dashboard');
    } else {
        res.render('admin-otp', { email: adminEmail, error: 'Invalid OTP' });
    }
});

app.get('/admin/dashboard', async (req, res) => {
    if (!req.session.isAdmin) return res.redirect('/admin/login');
    const templates = await getTemplates();
    res.render('admin-dashboard', { templates });
});

app.get('/admin/templates', async (req, res) => {
    if (!req.session.isAdmin) return res.redirect('/admin/login');
    let templates = await getTemplates();
    const search = req.query.search || '';

    if (search) {
        const query = search.toLowerCase();
        templates = templates.filter(t => 
            t.title.toLowerCase().includes(query) || 
            (t.category && t.category.toLowerCase().includes(query))
        );
    }

    res.render('admin-templates', { templates, search });
});

app.get('/admin/add-new', (req, res) => {
    if (!req.session.isAdmin) return res.redirect('/admin/login');
    res.render('admin-add');
});

app.get('/admin/settings', async (req, res) => {
    if (!req.session.isAdmin) return res.redirect('/admin/login');
    const settings = await getSettings();
    res.render('admin-settings', { settings });
});

app.post('/admin/update-settings', upload.single('qrImage'), async (req, res) => {
    if (!req.session.isAdmin) return res.status(403).send('Unauthorized');
    const { upiId, name, bankName, accountNo, ifsc } = req.body;
    const settings = await getSettings();

    const newSettings = {
        upiId, name, bankName, accountNo, ifsc,
        qrImageUrl: req.file ? `/uploads/qr/${req.file.filename}` : settings.qrImageUrl
    };

    await saveSettings(newSettings);
    res.redirect('/admin/settings');
});

app.post('/admin/add-template', upload.fields([
    { name: 'thumbnail', maxCount: 1 },
    { name: 'file', maxCount: 1 }
]), async (req, res) => {
    if (!req.session.isAdmin) return res.status(403).send('Unauthorized');

    const { title, description, price, category, previewUrl } = req.body;
    const templates = await getTemplates();

    const newTemplate = {
        id: Date.now().toString(),
        title,
        description,
        price: parseFloat(price),
        category,
        previewUrl,
        thumbnail: `/uploads/thumbnails/${req.files.thumbnail[0].filename}`,
        fileUrl: `/uploads/templates/${req.files.file[0].filename}`,
        createdAt: new Date()
    };

    templates.push(newTemplate);
    await saveTemplates(templates);
    res.redirect('/admin/dashboard');
});

app.get('/admin/edit/:id', async (req, res) => {
    if (!req.session.isAdmin) return res.redirect('/admin/login');
    const templates = await getTemplates();
    const template = templates.find(t => t.id === req.params.id);
    if (!template) return res.status(404).send('Template not found');
    res.render('admin-edit', { template });
});

app.post('/admin/update/:id', upload.fields([
    { name: 'thumbnail', maxCount: 1 },
    { name: 'file', maxCount: 1 }
]), async (req, res) => {
    if (!req.session.isAdmin) return res.status(403).send('Unauthorized');

    let templates = await getTemplates();
    const index = templates.findIndex(t => t.id === req.params.id);
    if (index === -1) return res.status(404).send('Not found');

    const { title, description, price, category, previewUrl } = req.body;

    // Update basic fields
    templates[index].title = title;
    templates[index].description = description;
    templates[index].price = parseFloat(price);
    templates[index].category = category;
    templates[index].previewUrl = previewUrl;

    // Handle new file uploads if provided
    if (req.files.thumbnail) {
        // delete old if needed
        templates[index].thumbnail = `/uploads/thumbnails/${req.files.thumbnail[0].filename}`;
    }
    if (req.files.file) {
        templates[index].fileUrl = `/uploads/templates/${req.files.file[0].filename}`;
    }

    await saveTemplates(templates);
    res.redirect('/admin/dashboard');
});

app.post('/admin/delete/:id', async (req, res) => {
    if (!req.session.isAdmin) return res.status(403).send('Unauthorized');
    let templates = await getTemplates();
    const template = templates.find(t => t.id === req.params.id);
    if (template) {
        // Option: Delete files too
        await fs.remove(path.join(__dirname, template.thumbnail));
        await fs.remove(path.join(__dirname, template.fileUrl));
    }
    templates = templates.filter(t => t.id !== req.params.id);
    await saveTemplates(templates);
    res.redirect('/admin/dashboard');
});

app.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/');
});

// Mock Payment Route
app.get('/checkout/:id', async (req, res) => {
    const templates = await getTemplates();
    const settings = await getSettings();
    const template = templates.find(t => t.id === req.params.id);
    if (!template) return res.status(404).send('Template not found');

    // 1. Generate Dynamic QR (Always includes the correct Amount/Price)
    const pa = settings.upiId;
    const pn = encodeURIComponent(settings.name);
    const am = template.price;
    const tn = encodeURIComponent('Payment for ' + template.title);
    const upiUrl = `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
    const dynamicQr = `https://chart.googleapis.com/chart?chs=200x200&cht=qr&chl=${encodeURIComponent(upiUrl)}`;

    res.render('checkout', {
        template,
        settings,
        qrUrl: dynamicQr, // This one has the price
        uploadedQr: settings.qrImageUrl // This is the admin's static upload
    });
});

app.post('/payment-success/:id', async (req, res) => {
    const templates = await getTemplates();
    const template = templates.find(t => t.id === req.params.id);
    if (!template) return res.status(404).send('Template error');

    // In a real app, you'd verify the payment and generate a secure download link
    res.render('success', { template });
});

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
