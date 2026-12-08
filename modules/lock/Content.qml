pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Layouts
import Caelestia.Config
import qs.components
import qs.components.controls
import qs.services

Item {
    id: root

    required property var lock
    required property bool portrait
    required property real surfaceHeight
    readonly property real wideSpacing: Tokens.spacing.largeIncreased * 2
    readonly property int minimumWidgetWidth: 240
    readonly property real preferredCenterScale: Math.min(1, surfaceHeight / 1440, width / Tokens.sizes.lock.centerWidth)
    readonly property bool stacked: portrait
                                    || width < Tokens.sizes.lock.centerWidth * preferredCenterScale + (minimumWidgetWidth + wideSpacing) * 2
    readonly property bool singleColumn: stacked && width < minimumWidgetWidth * 2 + Tokens.spacing.medium

    Center {
        id: center

        anchors.top: parent.top
        anchors.horizontalCenter: parent.horizontalCenter
        width: centerWidth
        height: root.stacked ? implicitHeight : root.height
        z: 1

        centerScale: root.stacked ? Math.min(root.preferredCenterScale, root.height / 2000) : root.preferredCenterScale
        lock: root.lock
    }

    Flickable {
        id: widgets

        anchors.fill: parent
        anchors.topMargin: root.stacked ? center.height + Tokens.spacing.largeIncreased : 0
        contentWidth: width
        contentHeight: root.stacked ? Math.max(height, layout.implicitHeight) : height
        flickableDirection: Flickable.VerticalFlick
        boundsBehavior: Flickable.StopAtBounds
        interactive: contentHeight > height
        clip: true

        StyledScrollBar.vertical: StyledScrollBar {
            visible: widgets.interactive
            policy: StyledScrollBar.AlwaysOn
            flickable: widgets
        }

        GridLayout {
            id: layout

            width: widgets.width
            height: widgets.contentHeight
            columnSpacing: root.stacked ? Tokens.spacing.medium : root.wideSpacing
            rowSpacing: Tokens.spacing.medium

            ColumnLayout {
                Layout.row: 0
                Layout.column: 0
                Layout.fillWidth: true
                Layout.preferredWidth: 1
                spacing: Tokens.spacing.medium

                WeatherInfo {
                    Layout.fillWidth: true
                    rootHeight: widgets.height
                }

                Fetch {
                    Layout.fillWidth: true
                    rootHeight: widgets.height
                }

                Media {
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    lock: root.lock
                }
            }

            Item {
                visible: !root.stacked
                Layout.row: 0
                Layout.column: 1
                Layout.preferredWidth: center.width
            }

            ColumnLayout {
                Layout.row: root.singleColumn ? 1 : 0
                Layout.column: root.singleColumn ? 0 : root.stacked ? 1 : 2
                Layout.fillWidth: true
                Layout.preferredWidth: 1
                spacing: Tokens.spacing.medium

                Resources {
                    Layout.fillWidth: true
                }

                StyledRect {
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    Layout.preferredHeight: root.stacked ? 160 : 0

                    bottomRightRadius: Tokens.rounding.extraLarge
                    radius: Tokens.rounding.medium
                    color: Colours.tPalette.m3surfaceContainer

                    NotifDock {
                        lock: root.lock
                    }
                }
            }
        }
    }
}
