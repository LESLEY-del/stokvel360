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

    if (!SUPABASE_URL) {
        console.error('SUPABASE_URL is missing');
    }

    if (!SUPABASE_PUBLISHABLE_KEY) {
        console.error('SUPABASE_PUBLISHABLE_KEY is missing');
    }

    if (!SUPABASE_SECRET_KEY) {
        console.error('SUPABASE_SECRET_KEY is missing');
    }

    process.exit(1);
}

// Secure backend database client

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

// Authentication client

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
// SECURITY AND MIDDLEWARE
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
// USER REGISTRATION
// ==========================================

app.post('/api/register', route(async (req) => {

    const { name, email, password } = req.body;

    if (!name || !email || !password) {
        throw new Error('All fields are required.');
    }

    if (password.length < 8) {
        throw new Error(
            'Password must contain at least 8 characters.'
        );
    }

    return get(
        auth().auth.signUp({
            email: email.trim(),
            password,
            options: {
                data: {
                    name: name.trim()
                }
            }
        })
    );
}));

// ==========================================
// USER LOGIN
// ==========================================

app.post('/api/login', route(async (req) => {

    const { email, password } = req.body;

    if (!email || !password) {
        throw new Error('Email and password are required.');
    }

    return get(
        auth().auth.signInWithPassword({
            email: email.trim(),
            password
        })
    );
}));

// ==========================================
// AUTHENTICATION MIDDLEWARE
// ==========================================

app.use('/api', async (req, res, next) => {

    try {

        const authorization = req.headers.authorization;

        if (!authorization?.startsWith('Bearer ')) {
            return res.status(401).json({
                error: 'Sign in required'
            });
        }

        const token = authorization.slice(7);

        const { data, error } =
            await auth().auth.getUser(token);

        if (error || !data.user) {
            return res.status(401).json({
                error: 'Invalid or expired session'
            });
        }

        req.u = data.user.id;

        await get(
            db.from('profiles').upsert({
                id: req.u,
                name: data.user.user_metadata?.name || 'Member'
            })
        );

        next();

    } catch (error) {

        console.error('Authentication error:', error.message);

        res.status(500).json({
            error: 'Profile unavailable'
        });

    }

});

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
        throw new Error('Owner access required');
    }

};

// ==========================================
// MEMBER DASHBOARD
// ==========================================

app.get('/api/me', route(async (req) => {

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
        memberships,
        notices
    };

}));

// ==========================================
// CREATE STOKVEL
// ==========================================

app.post('/api/groups', route(async (req) => {

    const { name, category } = req.body;

    if (!name || !category) {
        throw new Error(
            'Stokvel name and category are required.'
        );
    }

    return get(
        db.rpc('create_group', {
            n: name.trim(),
            c: category,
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
        throw new Error('Group and member ID are required.');
    }

    await owner(group, req.u);

    return get(
        db.from('members').insert({
            group_id: group,
            user_id: user
        })
    );

}));

// ==========================================
// ACCEPT MEMBERSHIP INVITATION
// ==========================================

app.post('/api/accept', route(async (req) => {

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

    if (!group || !name || !deadline) {
        throw new Error('Complete all event details.');
    }

    const contribution = Number(amount);

    if (
        !Number.isFinite(contribution) ||
        contribution <= 0
    ) {
        throw new Error('Enter a valid contribution amount.');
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
        throw new Error('Complete all administrator details.');
    }

    const expiry = new Date(expires);

    if (
        !Number.isFinite(expiry.getTime()) ||
        expiry <= new Date()
    ) {
        throw new Error('Expiry date must be in the future.');
    }

    const eventData = await get(
        db.from('events')
            .select('*')
            .eq('id', event)
            .single()
    );

    await owner(eventData.group_id, req.u);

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
        throw new Error('Select an event and member.');
    }

    if (
        !Number.isFinite(cashAmount) ||
        cashAmount <= 0
    ) {
        throw new Error('Enter a valid cash amount.');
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
// STOKVEL DETAILS AND PAYMENT REGISTER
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

        // Ordinary members can only view their own records.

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

            row.paid = paymentRecords
                .filter(
                    payment =>
                        payment.user_id === row.user_id
                )
                .reduce(
                    (total, payment) =>
                        total + Number(payment.amount),
                    0
                );

            const profile = await get(
                db.from('profiles')
                    .select('name')
                    .eq('id', row.user_id)
                    .maybeSingle()
            );

            row.name = profile?.name || 'Member';

        }

    }

    return {
        group,
        events
    };

}));

// ==========================================
// ERROR HANDLING
// ==========================================

app.use((error, req, res, next) => {

    console.error('Server error:', error.message);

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
    console.log('Cash record management system');
    console.log('====================================');

});
