.pragma library

// A client can remain mapped (and even report visible) on an inactive workspace.
function fullscreenClients(monitors, workspaces) {
    const clients = [];
    for (const monitor of monitors) {
        const output = monitor.lastIpcObject;
        if (output.disabled)
            continue;
        const special = output.specialWorkspace?.name;
        const workspace = special ? workspaces.find(ws => ws.name === special) : monitor.activeWorkspace;
        for (const window of workspace?.toplevels.values ?? []) {
            const client = window.lastIpcObject;
            // Hyprland uses 1 for maximized and bit 2 for fullscreen.
            if ((client.fullscreen & 2) && client.mapped !== false && !client.hidden && client.visible !== false)
                clients.push(client);
        }
    }
    return clients;
}

function appId(value) {
    return (value ?? "").toLowerCase().replace(/\.desktop$/, "").split(".").pop();
}

function ownsWindow(player, client) {
    // Chromium derivatives often omit DesktopEntry. Their instance suffix
    // distinguishes different browsers using the same MPRIS service name.
    const name = player.dbusName.replace(/^org\.mpris\.MediaPlayer2\./, "");
    const instance = name.match(/\.instance_?(\d+)$/);
    if (instance && client.pid > 0)
        return Number(instance[1]) === client.pid;

    const ids = [player.desktopEntry, player.identity, name.split(".")[0]].map(appId);
    return [client.class, client.initialClass].some(value => value && ids.includes(appId(value)));
}

function playing(client, players, categories) {
    if (client.contentType === "game" || client.contentType === "photo")
        return false;

    const video = client.contentType === "video";
    const matches = players.filter(player => ownsWindow(player, client));
    // A player without MPRIS can still advertise a video surface and hold
    // a Wayland idle inhibitor. An explicit MPRIS pause always takes priority.
    if (!matches.length)
        return !!client.inhibitingIdle && (video || categories.includes("Video"));

    return matches.some(player => {
        if (!player.isPlaying)
            return false;
        const url = String(player.metadata["xesam:url"] ?? "").split(/[?#]/)[0];
        if (/\.(mp3|flac|ogg|opus|m4a|aac|wav|wma|oga)$/i.test(url))
            return false;
        if (video || (player.fullscreen && !categories.includes("Audio")))
            return true;

        // A browser can share one player across tabs and windows. If it
        // doesn't mark the video surface, correlate the current track title.
        if (categories.includes("WebBrowser") || /\.(chromium|firefox)(\.|$)/i.test(player.dbusName)) {
            const title = player.trackTitle.trim().toLowerCase();
            return client.inhibitingIdle || (title.length > 0 && client.title.toLowerCase().includes(title));
        }

        return categories.includes("Video") || player.supportedMimeTypes.some(type => type.startsWith("video/"))
            || /\.(mp4|mkv|webm|avi|mov|m4v|mpg|mpeg|ogv|m3u8)$/i.test(url);
    });
}
