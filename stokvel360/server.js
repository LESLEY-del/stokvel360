import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';

const app = express();
const PORT = process.env.PORT || 3000;

// ==========================================
// SUPABASE CONFIGURATION
// ==========================================

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY =
    process.env.SUPABASE_PUBLISHABLE_KEY;
const SUPABASE_SECRET_KEY =
    process.env.SUPABASE_SECRET_KEY;

if (
    !SUPABASE_URL ||
    !SUPABASE_PUBLISHABLE_KEY ||
    !SUPABASE_SECRET_KEY
) {
    console.error('Missing Supabase environment variables.');
    process.exit(1);
}

const db = createClient(
    SUPABASE_URL,
    SUPABASE_SECRET_KEY,
    {
        auth: {
            persistSession: false,
            autoRefreshToken: false
        }
    }
);

const auth = () => createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
    {
        auth: {
            persistSession: false,
            autoRefreshToken: false
        }
    }
);

// ==========================================
// SECURITY
// ==========================================

app.set('trust proxy', 1);

app.use(helmet());

app.use(express.json({
    limit: '1mb'
}));

app.use('/api', rateLimit({
    windowMs: 60000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Too many requests. Please try again shortly.'
    }
}));

app.use(express.static('public'));

// ==========================================
// DATABASE HELPERS
// ==========================================

const get = async (promise) => {

    const { data, error } = await promise;

    if (error) {
        throw new Error(error.message);
    }

    return data;

};

const route = (fn) => async (req, res) => {

    try {

        const result = await fn(req);
        res.json(result);

    } catch (error) {

        res.status(400).json({
            error: error.message
        });

    }

};

// ==========================================
// HEALTH CHECK
// ==========================================

app.get('/api/health', (req, res) => {

    res.json({
        ok: true,
        application: 'Stokvel360',
        status: 'running'
    });

});

// ==========================================
// REGISTER ACCOUNT
// ==========================================

app.post('/api/register', route(async (req) => {

    const { name, email, password } = req.body;

    if (
        typeof name !== 'string' ||
        typeof email !== 'string' ||
        typeof password !== 'string' ||
        !name.trim() ||
        !email.trim()
    ) {
        throw new Error('All fields are required.');
    }

    if (password.length < 8) {
        throw new Error(
            'Password must contain at least 8 characters.'
        );
    }

    const options = {
        data: {
            name: name.trim()
        }
    };

    if (process.env.APP_URL) {
        options.emailRedirectTo = process.env.APP_URL;
    }

    return get(
        auth().auth.signUp({
            email: email.trim().toLowerCase(),
            password,
            options
        })
    );

}));

// ==========================================
// LOGIN
// ==========================================

app.post('/api/login', route(async (req) => {

    const { email, password } = req.body;

    if (
        typeof email !== 'string' ||
        typeof password !== 'string' ||
        !email.trim() ||
        !password
    ) {
        throw new Error(
            'Email and password are required.'
        );
    }

    return get(
        auth().auth.signInWithPassword({
            email: email.trim().toLowerCase(),
            password
        })
    );

}));

// ==========================================
// RESEND VERIFICATION EMAIL
// ==========================================

app.post('/api/resend-verification', route(async (req) => {

    const { email } = req.body;

    if (typeof email !== 'string' || !email.trim()) {
        throw new Error('Enter your email address.');
    }

    const options = {};

    if (process.env.APP_URL) {
        options.emailRedirectTo = process.env.APP_URL;
    }

    await get(
        auth().auth.resend({
            type: 'signup',
            email: email.trim().toLowerCase(),
            options
        })
    );

    return {
        success: true,
        message: 'Verification email requested. Please check your inbox.'
    };

}));

// ==========================================
// AUTHENTICATION MIDDLEWARE
// ==========================================

app.use('/api', async (req, res, next) => {

    try {

        const authorization = req.headers.authorization;

        if (!authorization?.startsWith('Bearer ')) {

            return res.status(401).json({
                error: 'Sign in required.'
            });

        }

        const token = authorization.slice(7);

        const { data, error } =
            await auth().auth.getUser(token);

        if (error || !data.user) {

            return res.status(401).json({
                error: 'Invalid or expired session.'
            });

        }

        req.u = data.user.id;
        req.user = data.user;

        let profile = await get(
            db.from('profiles')
                .select('*')
                .eq('id', req.u)
                .maybeSingle()
        );

        if (!profile) {

            profile = await get(
                db.from('profiles')
                    .upsert({
                        id: req.u,
                        name: data.user.user_metadata?.name
                            || 'Member'
                    }, {
                        onConflict: 'id',
                        ignoreDuplicates: true
                    })
                    .select()
                    .maybeSingle()
            );

            if (!profile) {

                profile = await get(
                    db.from('profiles')
                        .select('*')
                        .eq('id', req.u)
                        .single()
                );

            }

        }

        req.profile = profile;

        const allowedPaths = [
            '/profile',
            '/profile/complete',
            '/me'
        ];

        if (
            !req.profile.profile_completed &&
            !allowedPaths.includes(req.path)
        ) {

            return res.status(403).json({
                error: 'Please complete your profile first.',
                code: 'PROFILE_REQUIRED'
            });

        }

        next();

    } catch (error) {

        console.error(
            'Authentication error:',
            error.message
        );

        res.status(500).json({
            error: 'Unable to load your profile.'
        });

    }

});

// ==========================================
// GET MEMBER PROFILE
// ==========================================

app.get('/api/profile', route(async (req) => {

    return {
        ...req.profile,
        email: req.user.email
    };

}));

// ==========================================
// COMPLETE MEMBER PROFILE
// ==========================================

app.post('/api/profile/complete', route(async (req) => {

    const {
        first_name,
        surname,
        phone,
        house_number,
        village,
        section,
        town,
        province,
        terms_accepted
    } = req.body;

    const required = {
        first_name,
        surname,
        phone,
        house_number,
        village,
        town,
        province
    };

    for (const [field, value] of Object.entries(required)) {

        if (
            typeof value !== 'string' ||
            !value.trim() ||
            value.length > 150
        ) {

            throw new Error(
                `Please enter a valid ${field.replaceAll('_', ' ')}.`
            );

        }

    }

    const cleanPhone = phone.replace(/\s/g, '');

    if (!/^(?:\+27|0)[0-9]{9}$/.test(cleanPhone)) {

        throw new Error(
            'Enter a valid South African phone number.'
        );

    }

    if (terms_accepted !== true) {

        throw new Error(
            'You must accept the terms and privacy policy.'
        );

    }

    const provinces = [
        'Limpopo',
        'Gauteng',
        'Mpumalanga',
        'North West',
        'Free State',
        'KwaZulu-Natal',
        'Eastern Cape',
        'Western Cape',
        'Northern Cape'
    ];

    if (!provinces.includes(province)) {

        throw new Error('Select a valid province.');

    }

    const profile = await get(
        db.from('profiles')
            .update({

                name:
                    `${first_name.trim()} ${surname.trim()}`,

                first_name: first_name.trim(),
                surname: surname.trim(),
                phone: cleanPhone,
                house_number: house_number.trim(),
                village: village.trim(),

                section: typeof section === 'string'
                    ? section.trim().slice(0, 150)
                    : '',

                town: town.trim(),
                province,
                profile_completed: true,

                terms_accepted_at:
                    req.profile.terms_accepted_at ||
                    new Date().toISOString(),

                updated_at:
                    new Date().toISOString()

            })
            .eq('id', req.u)
            .select()
            .single()
    );

    return {
        success: true,
        message: 'Your profile has been completed.',
        profile
    };

}));

// ==========================================
// STOKVEL OWNER VERIFICATION
// ==========================================

const owner = async (groupId, userId) => {

    const groups = await get(
        db.from('groups')
            .select('id')
            .eq('id', groupId)
            .eq('owner', userId)
    );

    if (!groups.length) {

        throw new Error('Owner access required.');

    }

};

// ==========================================
// MEMBER DASHBOARD
// ==========================================

app.get('/api/me', route(async (req) => {

    if (!req.profile.profile_completed) {

        return {
            id: req.u,
            profile_completed: false,
            profile: req.profile,
            memberships: [],
            notices: []
        };

    }

    const memberships = await get(
        db.from('members')
            .select('*,groups(*)')
            .eq('user_id', req.u)
    );

    const notices = await get(
        db.from('notices')
            .select('*')
            .eq('user_id', req.u)
            .order('created_at', {
                ascending: false
            })
    );

    return {

        id: req.u,

        name: req.profile.name,

        membership_number:
            req.profile.membership_number,

        profile_completed:
            req.profile.profile_completed,

        profile: req.profile,

        memberships,

        notices

    };

}));

// ==========================================
// SEARCH REGISTERED MEMBER
// ==========================================

app.post('/api/search-member', route(async (req) => {

    const { group, membership_number } = req.body;

    if (
        !group ||
        typeof membership_number !== 'string' ||
        !membership_number.trim()
    ) {

        throw new Error(
            'Enter a valid membership number.'
        );

    }

    await owner(group, req.u);

    const member = await get(
        db.from('profiles')
            .select(`
                id,
                name,
                membership_number
            `)
            .eq(
                'membership_number',
                membership_number.trim().toUpperCase()
            )
            .eq('profile_completed', true)
            .maybeSingle()
    );

    if (!member) {

        throw new Error('Registered member not found.');

    }

    return member;

}));

// ==========================================
// CREATE STOKVEL
// ==========================================

app.post('/api/groups', route(async (req) => {

    const { name, category } = req.body;

    if (
        typeof name !== 'string' ||
        typeof category !== 'string' ||
        !name.trim() ||
        !category.trim()
    ) {

        throw new Error(
            'Stokvel name and category are required.'
        );

    }

    return get(
        db.rpc('create_group', {
            n: name.trim(),
            c: category.trim(),
            u: req.u
        })
    );

}));

// ==========================================
// INVITE MEMBER
// ==========================================

app.post('/api/invite', route(async (req) => {

    const { group, user } = req.body;

    if (!group || !user) {

        throw new Error(
            'Group and member ID are required.'
        );

    }

    await owner(group, req.u);

    const profile = await get(
        db.from('profiles')
            .select('id,profile_completed')
            .eq('id', user)
            .maybeSingle()
    );

    if (!profile || !profile.profile_completed) {

        throw new Error(
            'This member must register and complete their profile first.'
        );

    }

    const existing = await get(
        db.from('members')
            .select('*')
            .eq('group_id', group)
            .eq('user_id', user)
            .maybeSingle()
    );

    if (existing) {

        throw new Error(
            'This person is already a member or has a pending invitation.'
        );

    }

    return get(
        db.from('members').insert({
            group_id: group,
            user_id: user
        })
    );

}));

// ==========================================
// ACCEPT INVITATION
// ==========================================

app.post('/api/accept', route(async (req) => {

    if (!req.body.group) {

        throw new Error('Select a stokvel.');

    }

    return get(
        db.from('members')
            .update({
                accepted: true
            })
            .eq('group_id', req.body.group)
            .eq('user_id', req.u)
    );

}));

// ==========================================
// CREATE CONTRIBUTION EVENT
// ==========================================

app.post('/api/events', route(async (req) => {

    const {
        group,
        name,
        amount,
        deadline
    } = req.body;

    if (
        !group ||
        typeof name !== 'string' ||
        !name.trim() ||
        !deadline
    ) {

        throw new Error(
            'Complete all event details.'
        );

    }

    const contribution = Number(amount);

    if (
        !Number.isFinite(contribution) ||
        contribution <= 0 ||
        Math.abs(
            contribution * 100 -
            Math.round(contribution * 100)
        ) > 0.000001
    ) {

        throw new Error(
            'Enter a valid contribution amount.'
        );

    }

    if (!Number.isFinite(Date.parse(deadline))) {

        throw new Error('Enter a valid deadline.');

    }

    await owner(group, req.u);

    return get(
        db.rpc('create_event', {
            g: group,
            n: name.trim(),
            a: contribution,
            d: deadline
        })
    );

}));

// ==========================================
// TEMPORARY ADMINISTRATOR
// ==========================================

app.post('/api/delegate', route(async (req) => {

    const {
        event,
        user,
        expires
    } = req.body;

    if (!event || !user || !expires) {

        throw new Error(
            'Complete all administrator details.'
        );

    }

    const expiry = new Date(expires);

    if (
        !Number.isFinite(expiry.getTime()) ||
        expiry <= new Date()
    ) {

        throw new Error(
            'Expiry date must be in the future.'
        );

    }

    const eventData = await get(
        db.from('events')
            .select('*')
            .eq('id', event)
            .single()
    );

    await owner(eventData.group_id, req.u);

    await get(
        db.from('members')
            .select('*')
            .eq('group_id', eventData.group_id)
            .eq('user_id', user)
            .eq('accepted', true)
            .single()
    );

    await get(
        db.from('obligations')
            .select('*')
            .eq('event_id', eventData.id)
            .eq('user_id', user)
            .single()
    );

    return get(
        db.from('delegates').upsert({

            event_id: eventData.id,

            user_id: user,

            expires_at: expiry.toISOString()

        })
    );

}));

// ==========================================
// RECORD CASH PAYMENT
// ==========================================

app.post('/api/pay', route(async (req) => {

    const {
        event,
        user,
        amount
    } = req.body;

    const cashAmount = Number(amount);

    if (!event || !user) {

        throw new Error(
            'Select an event and member.'
        );

    }

    if (
        !Number.isFinite(cashAmount) ||
        cashAmount <= 0 ||
        Math.abs(
            cashAmount * 100 -
            Math.round(cashAmount * 100)
        ) > 0.000001
    ) {

        throw new Error(
            'Enter a valid cash amount.'
        );

    }

    const eventData = await get(
        db.from('events')
            .select('*')
            .eq('id', event)
            .single()
    );

    const group = await get(
        db.from('groups')
            .select('*')
            .eq('id', eventData.group_id)
            .single()
    );

    if (group.owner !== req.u) {

        const permission = await get(
            db.from('delegates')
                .select('*')
                .eq('event_id', event)
                .eq('user_id', req.u)
                .gt(
                    'expires_at',
                    new Date().toISOString()
                )
                .maybeSingle()
        );

        if (!permission) {

            throw new Error(
                'You do not have permission to record this payment.'
            );

        }

        await get(
            db.from('members')
                .select('*')
                .eq('group_id', group.id)
                .eq('user_id', req.u)
                .eq('accepted', true)
                .single()
        );

    }

    return get(
        db.rpc('record_cash', {

            e: event,

            u: user,

            a: cashAmount,

            actor: req.u

        })
    );

}));

// ==========================================
// STOKVEL DETAILS
// ==========================================

app.get('/api/group/:id', route(async (req) => {

    const groupId = req.params.id;

    await get(
        db.from('members')
            .select('*')
            .eq('group_id', groupId)
            .eq('user_id', req.u)
            .eq('accepted', true)
            .single()
    );

    const group = await get(
        db.from('groups')
            .select('*')
            .eq('id', groupId)
            .single()
    );

    const events = await get(
        db.from('events')
            .select('*')
            .eq('group_id', groupId)
    );

    for (const event of events) {

        const delegates = await get(
            db.from('delegates')
                .select('*')
                .eq('event_id', event.id)
                .eq('user_id', req.u)
                .gt(
                    'expires_at',
                    new Date().toISOString()
                )
        );

        event.manage =
            group.owner === req.u ||
            delegates.length > 0;

        let obligations = db
            .from('obligations')
            .select('*')
            .eq('event_id', event.id);

        let payments = db
            .from('payments')
            .select('*')
            .eq('event_id', event.id);

        if (!event.manage) {

            obligations = obligations.eq(
                'user_id',
                req.u
            );

            payments = payments.eq(
                'user_id',
                req.u
            );

        }

        event.rows = await get(obligations);

        const paymentRecords = await get(payments);

        for (const row of event.rows) {

            const paidCents = paymentRecords
                .filter(payment =>
                    payment.user_id === row.user_id
                )
                .reduce(
                    (total, payment) =>
                        total +
                        Math.round(Number(payment.amount) * 100),
                    0
                );

            row.paid = paidCents / 100;

            const requiredAmount = Number(
                row.amount ?? event.amount
            );

            if (Number.isFinite(requiredAmount)) {

                row.outstanding = Math.max(
                    0,
                    Math.round(requiredAmount * 100) -
                    paidCents
                ) / 100;

                if (row.paid >= requiredAmount) {

                    row.status = 'Paid';

                } else if (row.paid > 0) {

                    row.status = 'Partial';

                } else {

                    row.status = 'Unpaid';

                }

                row.overdue =
                    row.outstanding > 0 &&
                    new Date(event.deadline) < new Date();

            }

            const profile = await get(
                db.from('profiles')
                    .select('name,membership_number')
                    .eq('id', row.user_id)
                    .maybeSingle()
            );

            row.name =
                profile?.name || 'Member';

            row.membership_number =
                profile?.membership_number || '';

        }

    }

    return {
        group,
        events
    };

}));

// ==========================================
// NOTIFICATIONS
// ==========================================

app.get('/api/notifications', route(async (req) => {

    return get(
        db.from('notices')
            .select('*')
            .eq('user_id', req.u)
            .order('created_at', {
                ascending: false
            })
    );

}));

// ==========================================
// ERROR HANDLING
// ==========================================

app.use('/api', (req, res) => {

    res.status(404).json({
        error: 'API endpoint not found.'
    });

});

app.use((error, req, res, next) => {

    console.error(
        'Server error:',
        error.message
    );

    res.status(500).json({
        error: 'An unexpected server error occurred.'
    });

});

// ==========================================
// START STOKVEL360
// ==========================================

app.listen(PORT, '0.0.0.0', () => {

    console.log('====================================');
    console.log('STOKVEL360 SERVER STARTED');
    console.log(`Server running on port ${PORT}`);
    console.log('Supabase credentials loaded');
    console.log('Profile management enabled');
    console.log('Cash record management system');
    console.log('====================================');

});
