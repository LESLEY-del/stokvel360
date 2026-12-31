await get(
    db.from('profiles').upsert({
        id: req.u,
        name: data.user.user_metadata?.name || 'Member'
    })
);

next();
