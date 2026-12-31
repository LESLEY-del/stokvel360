'use strict';

// ==========================================
// STOKVEL360 APPLICATION STATE
// ==========================================

const state = {
    token: localStorage.getItem('stokvel360_token'),
    user: null,
    profile: null,
    memberships: [],
    notices: [],
    currentGroup: null,
    currentPanel: 'overview',
    busy: false
};

const $ = id => document.getElementById(id);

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

// ==========================================
// SECURITY HELPERS
// ==========================================

function escapeHTML(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

function money(value) {
    return new Intl.NumberFormat('en-ZA', {
        style: 'currency',
        currency: 'ZAR'
    }).format(Number(value) || 0);
}

function formatDate(value) {
    if (!value) return 'Not available';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return 'Not available';
    }

    return date.toLocaleString('en-ZA', {
        timeZone: 'Africa/Johannesburg',
        dateStyle: 'medium',
        timeStyle: 'short'
    });
}

function formData(form) {
    return Object.fromEntries(
        new FormData(form).entries()
    );
}

// ==========================================
// API CONNECTION
// ==========================================

async function api(path, method = 'GET', body) {

    const headers = {
        'Content-Type': 'application/json'
    };

    if (state.token) {
        headers.Authorization = `Bearer ${state.token}`;
    }

    const response = await fetch(`/api${path}`, {
        method,
        headers,
        body: body === undefined
            ? undefined
            : JSON.stringify(body)
    });

    const result = await response.json().catch(() => ({
        error: 'Unable to communicate with the server.'
    }));

    if (!response.ok) {

        if (response.status === 401 && state.token) {

            clearSession();
            showView('login');

        }

        if (result.code === 'PROFILE_REQUIRED') {

            showView('completeProfile');

        }

        throw new Error(
            result.error || 'Something went wrong.'
        );

    }

    return result;

}

// ==========================================
// WEBSITE MESSAGES
// ==========================================

let messageTimer;

function notify(message, type = 'success') {

    const box = $('message');

    if (!box) return;

    clearTimeout(messageTimer);

    box.textContent = message;
    box.className = `message ${type}`;
    box.hidden = false;

    messageTimer = setTimeout(() => {
        box.hidden = true;
    }, 7000);

}

function hideMessage() {

    if ($('message')) {
        $('message').hidden = true;
    }

}

// ==========================================
// NAVIGATION
// ==========================================

function showView(viewId) {

    document.querySelectorAll('.view').forEach(view => {
        view.hidden = view.id !== viewId;
    });

    const authenticatedView =
        viewId === 'dashboard' ||
        viewId === 'completeProfile';

    $('publicNav').hidden = authenticatedView;
    $('siteFooter').hidden = authenticatedView;

    window.scrollTo({
        top: 0,
        behavior: 'instant'
    });

}

function showPanel(panelId) {

    state.currentPanel = panelId;

    document.querySelectorAll('.panel').forEach(panel => {
        panel.hidden = panel.id !== panelId;
    });

    document.querySelectorAll('.dashboard-nav button')
        .forEach(button => {

            button.classList.toggle(
                'active',
                button.dataset.panel === panelId
            );

        });

    $('sidebar').classList.remove('open');

    window.scrollTo({
        top: 0,
        behavior: 'instant'
    });

}

// ==========================================
// SESSION MANAGEMENT
// ==========================================

function saveSession(session) {

    if (!session?.access_token) {
        throw new Error('Unable to establish a session.');
    }

    state.token = session.access_token;

    localStorage.setItem(
        'stokvel360_token',
        state.token
    );

}

function clearSession() {

    localStorage.removeItem('stokvel360_token');

    state.token = null;
    state.user = null;
    state.profile = null;
    state.memberships = [];
    state.notices = [];
    state.currentGroup = null;

}

function logout() {

    clearSession();

    showView('home');

    notify('You have been signed out on this device.');

}

// ==========================================
// FORM LOADING STATES
// ==========================================

function bindForm(id, handler) {

    const form = $(id);

    if (!form) return;

    form.addEventListener('submit', async event => {

        event.preventDefault();

        if (form.dataset.busy === 'true') return;

        form.dataset.busy = 'true';

        const button = form.querySelector(
            'button[type="submit"]'
        );

        const originalText = button?.textContent;

        if (button) {
            button.disabled = true;
            button.textContent = 'Please wait...';
        }

        try {

            hideMessage();

            await handler(form);

        } catch (error) {

            notify(error.message, 'error');

        } finally {

            form.dataset.busy = 'false';

            if (button) {
                button.disabled = false;
                button.textContent = originalText;
            }

        }

    });

}

// ==========================================
// REGISTER ACCOUNT
// ==========================================

bindForm('registerForm', async form => {

    const values = formData(form);

    if (values.password.length < 8) {

        throw new Error(
            'Your password must contain at least 8 characters.'
        );

    }

    if (values.password !== values.confirm_password) {

        throw new Error('Your passwords do not match.');

    }

    const result = await api('/register', 'POST', {

        name: values.name.trim(),
        email: values.email.trim(),
        password: values.password

    });

    $('verificationEmail').value = values.email;

    form.reset();

    if (result.session?.access_token) {

        saveSession(result.session);

        await loadDashboard();

    } else {

        showView('verification');

        notify(
            'Registration submitted. Please check your email.'
        );

    }

});

// ==========================================
// LOGIN
// ==========================================

bindForm('loginForm', async form => {

    const values = formData(form);

    const result = await api('/login', 'POST', {

        email: values.email.trim(),
        password: values.password

    });

    saveSession(result.session);

    form.reset();

    await loadDashboard();

    notify('Welcome to Stokvel360.');

});

// ==========================================
// RESEND VERIFICATION EMAIL
// ==========================================

bindForm('resendForm', async form => {

    const values = formData(form);

    const result = await api(
        '/resend-verification',
        'POST',
        {
            email: values.email.trim()
        }
    );

    notify(
        result.message ||
        'Verification email requested.'
    );

});

// ==========================================
// PROFILE COMPLETION
// ==========================================

function fillProfileForm() {

    const profile = state.profile || {};

    $('firstName').value = profile.first_name || '';
    $('surname').value = profile.surname || '';
    $('phone').value = profile.phone || '';
    $('houseNumber').value = profile.house_number || '';
    $('village').value = profile.village || '';
    $('section').value = profile.section || '';
    $('town').value = profile.town || '';
    $('province').value = profile.province || '';

    $('termsAccepted').checked =
        Boolean(profile.terms_accepted_at);

}

bindForm('profileForm', async form => {

    const values = formData(form);

    values.terms_accepted =
        $('termsAccepted').checked;

    const phone = values.phone.replace(/\s/g, '');

    if (!/^(?:\+27|0)[0-9]{9}$/.test(phone)) {

        throw new Error(
            'Enter a valid South African phone number.'
        );

    }

    if (!provinces.includes(values.province)) {

        throw new Error('Select your province.');

    }

    if (!values.terms_accepted) {

        throw new Error(
            'Please accept the terms and privacy policy.'
        );

    }

    const result = await api(
        '/profile/complete',
        'POST',
        values
    );

    state.profile = result.profile;

    await loadDashboard();

    notify('Your profile has been completed successfully.');

});

// ==========================================
// LOAD DASHBOARD
// ==========================================

async function loadDashboard() {

    const data = await api('/me');

    state.user = data;
    state.profile = data.profile;
    state.memberships = data.memberships || [];
    state.notices = data.notices || [];

    if (!data.profile_completed) {

        fillProfileForm();

        showView('completeProfile');

        return;

    }

    renderDashboard();

    showView('dashboard');

    showPanel('overview');

}

// ==========================================
// RENDER DASHBOARD
// ==========================================

function renderDashboard() {

    const profile = state.profile || {};

    const accepted = state.memberships.filter(
        member => member.accepted
    );

    const pending = state.memberships.filter(
        member => !member.accepted
    );

    const fullName = profile.name || 'Member';

    $('sidebarName').textContent = fullName;

    $('welcomeName').textContent =
        profile.first_name || fullName;

    $('sidebarMemberNumber').textContent =
        profile.membership_number || '';

    $('membershipNumber').textContent =
        profile.membership_number || 'Unavailable';

    $('profileInitials').textContent =
        fullName.split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map(word => word[0])
            .join('')
            .toUpperCase();

    $('totalStokvels').textContent = accepted.length;

    $('totalInvitations').textContent = pending.length;

    $('totalNotifications').textContent =
        state.notices.length;

    $('notificationCount').textContent =
        state.notices.length;

    renderStokvels();
    renderInvitations();
    renderNotifications();
    renderProfile();

}

// ==========================================
// MY STOKVELS
// ==========================================

function renderStokvels() {

    const container = $('stokvelList');

    const memberships = state.memberships.filter(
        member => member.accepted
    );

    if (!memberships.length) {

        container.innerHTML = `
            <div class="empty-state">
                <h3>No stokvels yet</h3>
                <p>Create a stokvel or accept an invitation.</p>
            </div>
        `;

        return;

    }

    container.innerHTML = memberships.map(member => {

        const group = member.groups || {};

        const role = group.owner === state.user.id
            ? 'Administrator'
            : 'Member';

        return `
            <article class="card stokvel-card">

                <span class="badge">
                    ${escapeHTML(group.category)}
                </span>

                <h2>${escapeHTML(group.name)}</h2>

                <p>Your role: ${escapeHTML(role)}</p>

                <button
                    class="primary-btn"
                    data-action="open-group"
                    data-id="${escapeHTML(group.id || member.group_id)}">

                    Open stokvel

                </button>

            </article>
        `;

    }).join('');

}

// ==========================================
// CREATE STOKVEL
// ==========================================

bindForm('createStokvelForm', async form => {

    const values = formData(form);

    await api('/groups', 'POST', values);

    form.reset();

    await loadDashboard();

    showPanel('myStokvels');

    notify('Your stokvel has been registered.');

});

// ==========================================
// OPEN STOKVEL
// ==========================================

async function openGroup(id) {

    const data = await api(
        `/group/${encodeURIComponent(id)}`
    );

    state.currentGroup = data;

    $('groupName').textContent = data.group.name;

    $('groupCategory').textContent =
        data.group.category;

    $('ownerActions').hidden =
        data.group.owner !== state.user.id;

    $('memberSearchResult').replaceChildren();

    renderEvents();

    showPanel('stokvelDetails');

}

// ==========================================
// SEARCH REGISTERED MEMBER
// ==========================================

bindForm('inviteForm', async form => {

    if (!state.currentGroup) {
        throw new Error('Select a stokvel first.');
    }

    const values = formData(form);

    const member = await api(
        '/search-member',
        'POST',
        {
            group: state.currentGroup.group.id,
            membership_number: values.membership_number
        }
    );

    $('memberSearchResult').innerHTML = `
        <div class="card">

            <h3>${escapeHTML(member.name)}</h3>

            <p>${escapeHTML(member.membership_number)}</p>

            <button
                class="primary-btn"
                data-action="invite-member"
                data-id="${escapeHTML(member.id)}">

                Send invitation

            </button>

        </div>
    `;

});

async function inviteMember(userId) {

    await api('/invite', 'POST', {

        group: state.currentGroup.group.id,
        user: userId

    });

    $('inviteForm').reset();

    $('memberSearchResult').replaceChildren();

    notify('Membership invitation sent.');

}

// ==========================================
// MEMBERSHIP INVITATIONS
// ==========================================

function renderInvitations() {

    const pending = state.memberships.filter(
        member => !member.accepted
    );

    const container = $('invitationList');

    if (!pending.length) {

        container.innerHTML = `
            <div class="empty-state">
                <h3>No pending invitations</h3>
                <p>Your invitations will appear here.</p>
            </div>
        `;

        return;

    }

    container.innerHTML = pending.map(member => `
        <article class="card">

            <h2>
                ${escapeHTML(member.groups?.name)}
            </h2>

            <p>
                You have been invited to join this stokvel.
            </p>

            <button
                class="primary-btn"
                data-action="accept-invite"
                data-id="${escapeHTML(member.group_id)}">

                Accept invitation

            </button>

        </article>
    `).join('');

}

async function acceptInvitation(groupId) {

    await api('/accept', 'POST', {
        group: groupId
    });

    await loadDashboard();

    showPanel('myStokvels');

    notify('You have joined the stokvel.');

}

// ==========================================
// CREATE CONTRIBUTION EVENT
// ==========================================

bindForm('eventForm', async form => {

    const values = formData(form);

    if (!state.currentGroup) {
        throw new Error('Select a stokvel first.');
    }

    const deadline = new Date(
        `${values.deadline}:00+02:00`
    );

    if (
        Number.isNaN(deadline.getTime()) ||
        deadline <= new Date()
    ) {

        throw new Error(
            'Select a future payment deadline.'
        );

    }

    const groupId = state.currentGroup.group.id;

    await api('/events', 'POST', {

        group: groupId,
        name: values.name.trim(),
        amount: Number(values.amount),
        deadline: deadline.toISOString()

    });

    form.reset();

    await openGroup(groupId);

    notify('Contribution event created.');

});

// ==========================================
// CONTRIBUTION EVENTS
// ==========================================

function renderEvents() {

    const events = state.currentGroup?.events || [];

    const container = $('eventList');

    if (!events.length) {

        container.innerHTML = `
            <div class="empty-state">

                <h3>No contribution events</h3>

                <p>
                    Contribution events will appear here.
                </p>

            </div>
        `;

        return;

    }

    container.innerHTML = events.map(event => {

        const rows = event.rows || [];

        const totalPaid = rows.reduce(
            (sum, row) => sum + Number(row.paid || 0),
            0
        );

        const totalOutstanding = rows.reduce(
            (sum, row) => {

                const required = Number(
                    row.amount ?? event.amount ?? 0
                );

                return sum + Math.max(
                    0,
                    required - Number(row.paid || 0)
                );

            },
            0
        );

        const isOwner =
            state.currentGroup.group.owner === state.user.id;

        return `
            <article class="card event-card">

                <h2>${escapeHTML(event.name)}</h2>

                <p>
                    Deadline:
                    ${escapeHTML(formatDate(event.deadline))}
                </p>

                <div class="stats-grid">

                    <div class="stat-card">
                        <span>Cash recorded</span>
                        <strong>${money(totalPaid)}</strong>
                    </div>

                    <div class="stat-card">
                        <span>Outstanding</span>
                        <strong>${money(totalOutstanding)}</strong>
                    </div>

                </div>

                <div class="table-wrapper">

                    <table>

                        <thead>
                            <tr>
                                <th>Member</th>
                                <th>Required</th>
                                <th>Paid</th>
                                <th>Outstanding</th>
                                <th>Status</th>
                                ${event.manage ? '<th>Action</th>' : ''}
                            </tr>
                        </thead>

                        <tbody>
                            ${rows.map(row =>
                                renderPaymentRow(event, row)
                            ).join('')}
                        </tbody>

                    </table>

                </div>

                ${isOwner ? `
                    <div class="delegate-section">

                        <h3>Temporary administrator</h3>

                        <label>
                            Select member
                        </label>

                        <select
                            data-delegate-member="${escapeHTML(event.id)}">

                            <option value="">
                                Select member
                            </option>

                            ${rows.map(row => `
                                <option value="${escapeHTML(row.user_id)}">
                                    ${escapeHTML(row.name)}
                                </option>
                            `).join('')}

                        </select>

                        <label>Access expiry date</label>

                        <input
                            type="datetime-local"
                            data-delegate-expiry="${escapeHTML(event.id)}">

                        <button
                            class="secondary-btn"
                            data-action="delegate"
                            data-id="${escapeHTML(event.id)}">

                            Assign temporary administrator

                        </button>

                    </div>
                ` : ''}

            </article>
        `;

    }).join('');

}

// ==========================================
// PAYMENT REGISTER
// ==========================================

function renderPaymentRow(event, row) {

    const required = Number(
        row.amount ?? event.amount ?? 0
    );

    const paid = Number(row.paid || 0);

    const outstanding = Math.max(
        0,
        required - paid
    );

    let status = 'Unpaid';
    let statusClass = 'unpaid';

    if (paid > required) {

        status = 'Overpaid';
        statusClass = 'paid';

    } else if (paid >= required) {

        status = 'Paid';
        statusClass = 'paid';

    } else if (paid > 0) {

        status = 'Partial';
        statusClass = 'partial';

    }

    if (
        outstanding > 0 &&
        new Date(event.deadline) < new Date()
    ) {

        status += ' — Overdue';

    }

    return `
        <tr>

            <td>
                <strong>${escapeHTML(row.name)}</strong>
                <small>
                    ${escapeHTML(row.membership_number)}
                </small>
            </td>

            <td>${money(required)}</td>

            <td>${money(paid)}</td>

            <td>${money(outstanding)}</td>

            <td>
                <span class="status ${statusClass}">
                    ${escapeHTML(status)}
                </span>
            </td>

            ${event.manage ? `
                <td>

                    <button
                        class="primary-btn small-btn"
                        data-action="record-payment"
                        data-event="${escapeHTML(event.id)}"
                        data-user="${escapeHTML(row.user_id)}">

                        Record cash

                    </button>

                </td>
            ` : ''}

        </tr>
    `;

}

// ==========================================
// RECORD CASH PAYMENT
// ==========================================

async function recordPayment(eventId, userId) {

    const event = state.currentGroup.events.find(
        item => String(item.id) === String(eventId)
    );

    const member = event?.rows?.find(
        row => String(row.user_id) === String(userId)
    );

    if (!event || !member || !event.manage) {

        throw new Error('Payment record unavailable.');

    }

    const required = Number(
        member.amount ?? event.amount ?? 0
    );

    const outstanding = Math.max(
        0,
        required - Number(member.paid || 0)
    );

    const input = window.prompt(
        `Record cash payment\n\n` +
        `Member: ${member.name}\n` +
        `Event: ${event.name}\n` +
        `Outstanding: ${money(outstanding)}\n\n` +
        `Enter cash received in Rand:`,
        outstanding > 0 ? outstanding.toFixed(2) : ''
    );

    if (input === null) return;

    if (!/^\d+(\.\d{1,2})?$/.test(input.trim())) {

        throw new Error('Enter a valid cash amount.');

    }

    const amount = Number(input);

    if (!Number.isFinite(amount) || amount <= 0) {

        throw new Error('Enter a valid cash amount.');

    }

    const confirmed = window.confirm(
        `Confirm cash received?\n\n` +
        `Member: ${member.name}\n` +
        `Event: ${event.name}\n` +
        `Cash received: ${money(amount)}`
    );

    if (!confirmed) return;

    await api('/pay', 'POST', {

        event: eventId,
        user: userId,
        amount

    });

    await openGroup(state.currentGroup.group.id);

    notify('Cash payment recorded successfully.');

}

// ==========================================
// TEMPORARY ADMINISTRATORS
// ==========================================

async function assignDelegate(eventId) {

    const memberSelect = document.querySelector(
        `[data-delegate-member="${CSS.escape(eventId)}"]`
    );

    const expiryInput = document.querySelector(
        `[data-delegate-expiry="${CSS.escape(eventId)}"]`
    );

    const user = memberSelect?.value;
    const expires = expiryInput?.value;

    if (!user || !expires) {

        throw new Error(
            'Select a member and an expiry date.'
        );

    }

    const expiry = new Date(`${expires}:00+02:00`);

    if (
        Number.isNaN(expiry.getTime()) ||
        expiry <= new Date()
    ) {

        throw new Error(
            'Expiry date must be in the future.'
        );

    }

    await api('/delegate', 'POST', {

        event: eventId,
        user,
        expires: expiry.toISOString()

    });

    notify(
        'Temporary administrator assigned successfully.'
    );

}

// ==========================================
// NOTIFICATIONS
// ==========================================

function renderNotifications() {

    const notices = state.notices || [];

    const renderNotice = notice => `
        <article class="card notification-card">

            <h3>
                ${escapeHTML(notice.title || 'Stokvel360 notification')}
            </h3>

            <p>
                ${escapeHTML(
                    notice.message ||
                    notice.body ||
                    notice.text ||
                    ''
                )}
            </p>

            <small>
                ${escapeHTML(formatDate(notice.created_at))}
            </small>

        </article>
    `;

    const empty = `
        <div class="empty-state">
            <h3>No notifications</h3>
            <p>You are up to date.</p>
        </div>
    `;

    $('notificationList').innerHTML =
        notices.length
            ? notices.map(renderNotice).join('')
            : empty;

    $('recentNotifications').innerHTML =
        notices.length
            ? notices.slice(0, 5).map(renderNotice).join('')
            : empty;

}

async function refreshNotifications() {

    if (!state.token || !state.profile?.profile_completed) {
        return;
    }

    const notices = await api('/notifications');

    state.notices = notices || [];

    $('notificationCount').textContent =
        state.notices.length;

    $('totalNotifications').textContent =
        state.notices.length;

    renderNotifications();

}

// ==========================================
// MY PROFILE
// ==========================================

function renderProfile() {

    const profile = state.profile || {};

    const fields = [

        ['Membership number', profile.membership_number],
        ['First name', profile.first_name],
        ['Surname', profile.surname],
        ['Phone number', profile.phone],
        ['House / stand number', profile.house_number],
        ['Village / Township', profile.village],
        ['Section / Extension', profile.section],
        ['Town / Municipality', profile.town],
        ['Province', profile.province]

    ];

    $('profileDetails').innerHTML = fields.map(
        ([label, value]) => `
            <div class="profile-row">

                <span>${escapeHTML(label)}</span>

                <strong>
                    ${escapeHTML(value || 'Not provided')}
                </strong>

            </div>
        `
    ).join('');

}

// ==========================================
// COPY MEMBERSHIP NUMBER
// ==========================================

async function copyMembership() {

    const number = state.profile?.membership_number;

    if (!number) {

        throw new Error('Membership number unavailable.');

    }

    await navigator.clipboard.writeText(number);

    notify('Membership number copied.');

}

// ==========================================
// BUTTON ACTIONS
// ==========================================

document.addEventListener('click', async event => {

    const button = event.target.closest('button');

    if (!button) return;

    const view = button.dataset.view;
    const panel = button.dataset.panel;
    const action = button.dataset.action;

    if (view) {

        hideMessage();

        if (state.token && state.profile) {

            if (!state.profile.profile_completed) {

                fillProfileForm();
                showView('completeProfile');

            } else {

                showView('dashboard');
                showPanel('overview');

            }

        } else {

            showView(view);

        }

        return;

    }

    if (panel) {

        showPanel(panel);

        if (panel === 'notifications') {

            try {

                await refreshNotifications();

            } catch (error) {

                notify(error.message, 'error');

            }

        }

        return;

    }

    if (!action || button.disabled) return;

    button.disabled = true;

    try {

        switch (action) {

            case 'logout':

                logout();

                break;

            case 'open-group':

                await openGroup(button.dataset.id);

                break;

            case 'invite-member':

                await inviteMember(button.dataset.id);

                break;

            case 'accept-invite':

                await acceptInvitation(button.dataset.id);

                break;

            case 'record-payment':

                await recordPayment(
                    button.dataset.event,
                    button.dataset.user
                );

                break;

            case 'delegate':

                await assignDelegate(button.dataset.id);

                break;

            case 'copy-membership':

                await copyMembership();

                break;

            case 'edit-profile':

                fillProfileForm();

                showView('completeProfile');

                break;

        }

    } catch (error) {

        notify(error.message, 'error');

    } finally {

        button.disabled = false;

    }

});

// ==========================================
// MOBILE NAVIGATION
// ==========================================

$('menuToggle')?.addEventListener('click', () => {

    $('sidebar').classList.toggle('open');

});

// ==========================================
// EMAIL VERIFICATION REDIRECT
// ==========================================

function handleVerificationRedirect() {

    const hash = new URLSearchParams(
        window.location.hash.slice(1)
    );

    const query = new URLSearchParams(
        window.location.search
    );

    const error =
        hash.get('error_description') ||
        query.get('error_description');

    if (error) {

        history.replaceState(
            null,
            '',
            window.location.pathname
        );

        showView('verification');

        notify(error, 'error');

        return true;

    }

    if (
        hash.get('access_token') ||
        hash.get('type') === 'signup'
    ) {

        history.replaceState(
            null,
            '',
            window.location.pathname
        );

        clearSession();

        showView('login');

        notify(
            'Email confirmation received. Please sign in.'
        );

        return true;

    }

    return false;

}

// ==========================================
// APPLICATION STARTUP
// ==========================================

async function initialize() {

    if (handleVerificationRedirect()) {
        return;
    }

    if (!state.token) {

        showView('home');

        return;

    }

    try {

        await loadDashboard();

    } catch (error) {

        clearSession();

        showView('login');

        notify(error.message, 'error');

    }

}

initialize();

// ==========================================
// AUTOMATIC NOTIFICATION REFRESH
// ==========================================

setInterval(() => {

    if (
        state.token &&
        state.profile?.profile_completed &&
        document.visibilityState === 'visible'
    ) {

        refreshNotifications().catch(error => {
            console.warn(
                'Notification refresh:',
                error.message
            );
        });

    }

}, 60000);
