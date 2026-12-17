// Run with qs -p scripts/test-controller-activity.qml in a Wayland session
// with the Caelestia plugin. No idle actions or synthetic input are sent.
pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Caelestia.Services

ShellRoot {
    id: root

    property int pulses: 0
    property double lastInput: 0

    Loader {
        id: monitor

        readonly property var activity: item

        Component.onCompleted: setSource("file://" + Quickshell.shellPath("../daemons/ActivityMonitor.qml"), {
            timeout: 0.25,
            respectInhibitors: false
        })
    }

    Connections {
        function onIsIdleChanged(): void {
            if (!monitor.activity.isIdle)
                return;
            if (!root.pulses) {
                pulsesTimer.start();
                return;
            }
            if (root.pulses < 10 || Date.now() - root.lastInput < 220) {
                console.error("Idle fired during controller activity");
                Qt.exit(1);
                return;
            }
            console.log("Controller activity kept the monitor active until the last input timed out");
            Qt.quit();
        }

        target: monitor.activity
    }

    Timer {
        id: pulsesTimer

        interval: 70
        repeat: true
        onTriggered: {
            root.pulses++;
            root.lastInput = Date.now();
            ControllerActivity.activity();
            if (root.pulses === 10)
                stop();
        }
    }

    Timer {
        running: true
        interval: 5000
        onTriggered: {
            console.error("No idle transition. Leave the keyboard and mouse idle during this test.");
            Qt.exit(1);
        }
    }
}
