// Run without locking the live session: node --test scripts/test-idle-policy.cjs
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../services/KeepAwake.qml"), "utf8");
const monitorsSource = readFileSync(join(__dirname, "../daemons/IdleMonitors.qml"), "utf8");
const video = vm.createContext({});
vm.runInContext(readFileSync(join(__dirname, "../daemons/FullscreenVideo.js"), "utf8").replace(/^\.pragma library\s*/, ""), video);
const timeouts = [
    { idleAction: "lock", timeout: 900 },
    { idleAction: "dpms off", returnAction: "dpms on", timeout: 1200 },
    { idleAction: ["systemctl", "suspend-then-hibernate"], timeout: 1800 }
];

function blockBody(src, name, indent) {
    const re = new RegExp(`^${indent}readonly property bool ${name}: \\{\\n([\\s\\S]*?)^${indent}\\}`, "m");
    const match = src.match(re);
    assert.ok(match, `${name} block not found`);
    return match[1];
}

// Execute the actual production QML functions and bindings, stripping type annotations.
function policy() {
    const root = {};
    const state = { inhibitIdle: false, inhibitingIdleSince: -1 };
    const persistent = { keepAwakeAllowLock: true, keepAwakeAllowScreenBlank: false };
    const idle = { inhibitWhenAudio: false, inhibitWhenCharging: false };
    const context = vm.createContext({ root, RuntimeState: state, PersistentState: persistent });
    for (const [, name, params, body] of source.matchAll(/^    function (\w+)\(([^)]*)\): \w+ \{\n([\s\S]*?)^    \}/gm)) {
        vm.runInContext(`function ${name}(${params.replace(/:\s*\w+/g, "")}) {\n${body}\n}`, context);
        root[name] = context[name];
    }
    for (const [, name, expression] of source.matchAll(/^    readonly property bool (\w+): (.+)$/gm)) {
        Object.defineProperty(root, name, { get: () => vm.runInContext(expression, context) });
        Object.defineProperty(context, name, { get: () => root[name] });
    }
    const monitors = { hasPlayer: false, playingFullscreenVideo: false, isCharging: false };
    const monitorContext = vm.createContext({ KeepAwake: root, GlobalConfig: { general: { idle } }, root: monitors });
    for (const name of ["hasPlayer", "isCharging"])
        Object.defineProperty(monitorContext, name, { get: () => monitors[name] });
    vm.runInContext(`function enabled() {\n${blockBody(monitorsSource, "enabled", "    ")}\n}`, monitorContext);
    Object.defineProperty(monitors, "enabled", { get: () => monitorContext.enabled() });
    vm.runInContext(`function watching(modelData) {\n${blockBody(monitorsSource, "watching", "            ")}\n}`, monitorContext);
    return { root, state, persistent, idle, monitors, watching: entry => monitorContext.watching(entry) };
}

for (const allowLock of [false, true]) {
    for (const allowBlank of [false, true]) {
        test(`Keep Awake on: lock=${allowLock}, screen blank=${allowBlank}`, () => {
            const p = policy();
            p.state.inhibitIdle = true;
            p.persistent.keepAwakeAllowLock = allowLock;
            p.persistent.keepAwakeAllowScreenBlank = allowBlank;
            assert.equal(p.watching(timeouts[0]), allowLock);
            assert.equal(p.watching(timeouts[1]), allowBlank);
            assert.equal(p.watching(timeouts[2]), false);
            assert.equal(p.root.inhibiting, !allowLock && !allowBlank);
        });
        test(`Turning Keep Awake off restores every timer and preserves ${allowLock}/${allowBlank}`, () => {
            const p = policy();
            p.persistent.keepAwakeAllowLock = allowLock;
            p.persistent.keepAwakeAllowScreenBlank = allowBlank;
            for (let i = 0; i < 3; i++) {
                p.state.inhibitIdle = true;
                p.state.inhibitIdle = false;
                assert.equal(p.root.inhibiting, false);
                for (const entry of timeouts)
                    assert.equal(p.watching(entry), true);
                assert.equal(p.root.allowLock, allowLock);
                assert.equal(p.root.allowScreenBlank, allowBlank);
            }
        });
    }
}

test("defaults allow lock and keep the display on", () => {
    const p = policy();
    p.state.inhibitIdle = true;
    assert.equal(p.watching(timeouts[0]), true);
    assert.equal(p.watching(timeouts[1]), false);
    assert.equal(p.watching(timeouts[2]), false);
});

for (const action of [["systemctl", "suspend"], ["hibernate"], ["suspendThenHibernate"], ["systemctl", "hybrid-sleep"]]) {
    test(`sleep action ${JSON.stringify(action)} is blocked in every enabled combination`, () => {
        const p = policy();
        p.state.inhibitIdle = true;
        for (const lock of [false, true]) for (const blank of [false, true]) {
            p.persistent.keepAwakeAllowLock = lock;
            p.persistent.keepAwakeAllowScreenBlank = blank;
            assert.equal(p.root.isSleepAction(action), true);
            assert.equal(p.watching({ idleAction: action }), false);
        }
    });
}

test("loginctl lock aliases and Hyprland DPMS commands respect the independent options", () => {
    const p = policy();
    p.state.inhibitIdle = true;
    for (const action of ["lock", ["lock"], ["loginctl", "lock-session"], ["loginctl", "lock-sessions"]]) {
        assert.equal(p.watching({ idleAction: action }), true);
        p.persistent.keepAwakeAllowLock = false;
        assert.equal(p.watching({ idleAction: action }), false);
        p.persistent.keepAwakeAllowLock = true;
    }
    for (const action of ["dpms off", ["hyprctl", "dispatch", "dpms off"]]) {
        assert.equal(p.watching({ idleAction: action }), false);
        p.persistent.keepAwakeAllowScreenBlank = true;
        assert.equal(p.watching({ idleAction: action }), true);
        p.persistent.keepAwakeAllowScreenBlank = false;
    }
});

test("audio, charging and disabled timeout settings remain independent", () => {
    const p = policy();
    p.monitors.hasPlayer = true;
    p.idle.inhibitWhenAudio = true;
    assert.equal(p.watching(timeouts[0]), false);
    p.idle.inhibitWhenAudio = false;
    assert.equal(p.watching(timeouts[0]), true);
    assert.equal(p.watching({ idleAction: "lock", inhibitWhenAudio: true }), false);
    p.monitors.isCharging = true;
    p.idle.inhibitWhenCharging = true;
    assert.equal(p.watching(timeouts[0]), false);
    p.idle.inhibitWhenCharging = false;
    assert.equal(p.watching(timeouts[0]), true);
    assert.equal(p.watching({ idleAction: "lock", inhibitWhenCharging: true }), false);
    assert.equal(p.watching({ idleAction: "lock", enabled: false }), false);
});

const browser = { class: "helium", pid: 42, title: "Example - YouTube - Helium", fullscreen: 2 };
const player = {
    dbusName: "org.mpris.MediaPlayer2.chromium.instance42",
    isPlaying: true, trackTitle: "Example", metadata: {}, supportedMimeTypes: []
};
const workspace = (...clients) => ({ toplevels: { values: clients.map(lastIpcObject => ({ lastIpcObject })) } });
const monitor = (...clients) => ({ lastIpcObject: {}, activeWorkspace: workspace(...clients) });

test("playing video on a second monitor stops every timer independently of manual Keep Awake", () => {
    const p = policy();
    const session = { ...player };
    const screens = [monitor({ class: "game", fullscreen: 2 }), monitor(browser)];
    function watching() {
        p.monitors.playingFullscreenVideo = video.fullscreenClients(screens, []).some(c => video.playing(c, [session], ["WebBrowser"]));
        return timeouts.map(t => p.watching({ ...t, respectInhibitors: false }));
    }
    assert.deepEqual(watching(), [false, false, false]);
    assert.equal(p.root.enabled, false);
    session.isPlaying = false;
    assert.deepEqual(watching(), [true, true, true]);
    p.state.inhibitIdle = true;
    session.isPlaying = true;
    assert.deepEqual(watching(), [false, false, false]);
    screens[1] = monitor({ ...browser, fullscreen: 0 });
    assert.deepEqual(watching(), [true, false, false]);
    assert.equal(p.root.enabled, true);
});

test("only visible fullscreen windows on the displayed workspaces count", () => {
    for (const state of [{ fullscreen: 0 }, { fullscreen: 1 }, { mapped: false }, { hidden: true }, { visible: false }])
        assert.equal(video.fullscreenClients([monitor({ ...browser, ...state })], []).length, 0);
    const output = monitor(browser);
    output.lastIpcObject.disabled = true;
    assert.equal(video.fullscreenClients([output], []).length, 0);
    output.lastIpcObject = { specialWorkspace: { name: "special:overlay" } };
    const overlay = { name: "special:overlay", ...workspace() };
    assert.equal(video.fullscreenClients([output], [overlay]).length, 0);
    overlay.toplevels = workspace(browser).toplevels;
    assert.equal(video.fullscreenClients([output], [overlay]).length, 1);
    assert.equal(video.fullscreenClients([monitor()], [overlay]).length, 0);
});

test("a different browser process, background tab, or unrelated audio cannot inhibit fullscreen", () => {
    const playing = (window, session) => video.playing(window, [session], ["WebBrowser"]);
    assert.equal(playing(browser, player), true);
    assert.equal(playing({ ...browser, pid: 123 }, player), false);
    assert.equal(playing({ ...browser, title: "Mail - Helium" }, player), false);
    assert.equal(playing(browser, { ...player, dbusName: "org.mpris.MediaPlayer2.spotify" }), false);
    assert.equal(playing(browser, { ...player, metadata: { "xesam:url": "file:///music.flac" } }), false);
    const firefox = { class: "org.mozilla.firefox", title: "Movie - Mozilla Firefox" };
    const session = { ...player, dbusName: "org.mpris.MediaPlayer2.firefox", trackTitle: "Movie" };
    assert.equal(playing(firefox, session), true);
    assert.equal(playing({ ...firefox, title: "Netflix", inhibitingIdle: true }, session), true);
    assert.equal(playing({ ...firefox, inhibitingIdle: true }, { ...session, isPlaying: false }), false);
});

test("native media players respect pause, even with a lingering surface inhibitor", () => {
    const vlc = { class: "org.videolan.VLC", contentType: "video", inhibitingIdle: true };
    const session = { ...player, dbusName: "org.mpris.MediaPlayer2.vlc", desktopEntry: "vlc", metadata: { "xesam:url": "file:///movie.mkv" } };
    assert.equal(video.playing({ class: "vlc" }, [session], []), true);
    assert.equal(video.playing(vlc, [{ ...session, isPlaying: false }, player], []), false);
    assert.equal(video.playing(vlc, [], []), true);
    assert.equal(video.playing({ ...vlc, inhibitingIdle: false }, [], []), false);
    assert.equal(video.playing({ class: "mpv", inhibitingIdle: true }, [], ["Video"]), true);
    assert.equal(video.playing({ class: "game", inhibitingIdle: true }, [], ["Game"]), false);
    assert.equal(video.playing({ ...vlc, contentType: "game" }, [session], ["Video"]), false);
    const music = { ...player, dbusName: "org.mpris.MediaPlayer2.spotify", fullscreen: true };
    assert.equal(video.playing({ class: "spotify" }, [music], ["Audio", "Player"]), false);
});
