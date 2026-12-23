import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

BarWidget {
  id: root
  moduleName: "nion.claude-usage"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  readonly property string recordPath: Quickshell.env("HOME") + "/.local/state/omarchy/agents/usage/claude.json"
  // Set to a record's JSON to look at a state without touching the file.
  property string recordOverride: ""
  readonly property var usage: Model.parse(recordOverride !== "" ? recordOverride : record.text)

  readonly property string barMetric: String(setting("barMetric", "Session"))
  readonly property int refreshIntervalSec: Math.max(60, Number(setting("refreshIntervalSec", 300)) || 300)

  property double now: Date.now()
  property bool popupOpen: false
  function close() { popupOpen = false }

  readonly property var sessionLimit: Model.findLimit(usage.limits, "Session")
  readonly property var weeklyLimit: Model.findLimit(usage.limits, "Weekly")
  readonly property var barLimit: barMetric === "Tokens" ? null : (barMetric === "Weekly" && weeklyLimit ? weeklyLimit : sessionLimit)
  readonly property bool nearLimit: Model.highest(usage.limits, now) >= 0.9

  function percentText(fraction) {
    return strings.t("percent").arg(I18n.formatNumber(Math.round(fraction * 100)))
  }

  function tokensText(n) {
    var c = Model.compact(n)
    return I18n.formatNumber(c.value, c.decimals) + c.unit
  }

  function resetText(limit) {
    if (!limit || limit.resetsAt <= 0) return ""
    var left = Model.remaining(limit.resetsAt, now)
    if (left.total <= 0) return strings.t("reset.now")
    if (left.days > 0) return strings.t("reset.days").arg(I18n.formatNumber(left.days)).arg(I18n.formatNumber(left.hours))
    if (left.hours > 0) return strings.t("reset.hours").arg(I18n.formatNumber(left.hours)).arg(I18n.formatNumber(left.minutes))
    return strings.t("reset.minutes").arg(I18n.formatNumber(left.minutes))
  }

  function updatedText() {
    if (usage.updatedAt <= 0) return strings.t("updated.never")
    var minutes = Math.max(0, Math.floor((now - usage.updatedAt) / 60000))
    if (minutes < 1) return strings.t("updated.now")
    if (minutes < 60) return strings.tn("updated.minutes", minutes).arg(I18n.formatNumber(minutes))
    var hours = Math.floor(minutes / 60)
    return strings.tn("updated.hours", hours).arg(I18n.formatNumber(hours))
  }

  function dayLetter(day) {
    var date = new Date(day.year, day.month - 1, day.day)
    return Qt.locale(I18n.formatLocale).dayName(date.getDay(), Locale.NarrowFormat)
  }

  readonly property string barText: {
    var glyph = "\u{F0674}"
    if (barLimit) return glyph + " " + percentText(Model.percentAt(barLimit, now))
    if (usage.todayTokens > 0 || usage.ready) return glyph + " " + tokensText(usage.todayTokens)
    return glyph
  }

  readonly property string tooltip: {
    if (!usage.ready && usage.updatedAt <= 0) return strings.t("tooltip.empty")
    var tokens = strings.t("tooltip.tokens").arg(tokensText(usage.todayTokens))
    if (!sessionLimit) return tokens
    return strings.t("tooltip.session").arg(percentText(Model.percentAt(sessionLimit, now))).arg(tokens)
  }

  // limitsOnly asks Anthropic for the limits without rereading every transcript.
  function refresh(limitsOnly) {
    if (updater.running) return
    updater.command = limitsOnly
      ? ["omarchy-agent-usage-update", "--limits-only", "claude"]
      : ["omarchy-agent-usage-update", "claude"]
    updater.running = true
  }

  onPopupOpenChanged: {
    now = Date.now()
    if (popupOpen && recordOverride === "") refresh(true)
  }

  // omarchy-shell nion.claude-usage toggle|refresh, for a keybinding.
  IpcHandler {
    target: "nion.claude-usage"
    function toggle(): void { root.popupOpen = !root.popupOpen }
    function refresh(): void { root.refresh(false) }
  }

  Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  WatchedFile { id: record; path: root.recordPath }

  Process { id: updater }

  // The Agents panel keeps the same record current, so only ask for an update
  // when nobody has written one within the interval.
  Timer {
    interval: (root.popupOpen ? 30 : root.refreshIntervalSec) * 1000
    running: true
    repeat: true
    triggeredOnStart: true
    onTriggered: {
      root.now = Date.now()
      if (root.recordOverride === "" && root.now - root.usage.updatedAt >= root.refreshIntervalSec * 1000) root.refresh(false)
    }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: root.barText
    active: root.nearLimit
    tooltipText: root.tooltip
    onPressed: function(mouseButton) {
      if (mouseButton === Qt.RightButton) root.refresh(false)
      else root.popupOpen = !root.popupOpen
    }
  }

  PopupCard {
    id: popup
    anchorItem: root
    bar: root.bar
    owner: root
    open: root.popupOpen
    contentWidth: popup.fittedContentWidth(Style.space(300))
    contentHeight: popup.fittedContentHeight(column.implicitHeight)

    Column {
      id: column
      width: parent.width
      spacing: Style.space(12)

      Line {
        bold: true
        name: strings.t("title")
        value: root.usage.tier
      }

      Label {
        visible: text !== ""
        width: parent.width
        dim: true
        wrapMode: Text.Wrap
        maximumLineCount: 3
        text: !root.usage.ready && root.usage.updatedAt <= 0 ? strings.t("empty")
          : (root.usage.status !== "" ? root.usage.status : (root.usage.stale ? strings.t("stale") : ""))
      }

      // Limits: a meter per window and when it starts over.
      Column {
        width: parent.width
        spacing: Style.space(8)
        visible: root.usage.limits.length > 0

        Repeater {
          model: root.usage.limits
          Column {
            id: limitRow
            required property var modelData
            readonly property real used: Model.percentAt(modelData, root.now)
            width: parent.width
            spacing: Style.space(4)

            Line {
              name: limitRow.modelData.label
              value: root.percentText(limitRow.used)
            }
            Rectangle {
              width: parent.width
              height: Style.space(4)
              radius: height / 2
              color: Util.alpha(Commons.Color.popups.text, 0.14)
              Rectangle {
                anchors.left: parent.left
                width: Math.max(limitRow.used > 0 ? height : 0, parent.width * limitRow.used)
                height: parent.height
                radius: height / 2
                color: limitRow.used >= 0.9 ? Commons.Color.urgent
                  : (limitRow.used >= 0.75 ? Commons.Color.warning : Commons.Color.accent)
                Behavior on width {
                  NumberAnimation { duration: Style.duration(180); easing.type: Easing.OutCubic }
                }
              }
            }
            Label {
              width: parent.width
              dim: true
              font.pixelSize: Style.font.caption
              text: root.resetText(limitRow.modelData)
              visible: text !== ""
            }
          }
        }
      }

      // Today.
      Column {
        width: parent.width
        spacing: Style.space(4)

        Line {
          name: strings.t("today")
          value: strings.t("tokens").arg(root.tokensText(root.usage.todayTokens))
        }
        Label {
          width: parent.width
          dim: true
          font.pixelSize: Style.font.caption
          text: strings.t("today.activity")
            .arg(strings.tn("prompts", root.usage.todayPrompts).arg(I18n.formatNumber(root.usage.todayPrompts)))
            .arg(strings.tn("sessions", root.usage.todaySessions).arg(I18n.formatNumber(root.usage.todaySessions)))
        }
        Repeater {
          model: root.usage.todayModels
          Line {
            required property var modelData
            dim: true
            name: Model.modelName(modelData.name)
            value: root.tokensText(modelData.tokens)
          }
        }
      }

      // The last week, a bar a day.
      Column {
        id: week
        width: parent.width
        spacing: Style.space(4)
        visible: root.usage.days.length > 1
        readonly property real peak: {
          var top = 0
          for (var i = 0; i < root.usage.days.length; i++) top = Math.max(top, root.usage.days[i].tokens)
          return top
        }
        readonly property real slot: root.usage.days.length > 0
          ? (width - Style.space(4) * (root.usage.days.length - 1)) / root.usage.days.length : 0

        Label { text: strings.t("week") }
        Row {
          spacing: Style.space(4)
          Repeater {
            model: root.usage.days
            Column {
              id: dayColumn
              required property var modelData
              required property int index
              width: week.slot
              spacing: Style.space(3)
              Item {
                width: parent.width
                height: Style.space(36)
                Rectangle {
                  anchors.bottom: parent.bottom
                  width: parent.width
                  height: Math.max(Style.space(2), week.peak > 0 ? parent.height * dayColumn.modelData.tokens / week.peak : 0)
                  radius: Style.space(2)
                  color: dayColumn.index === root.usage.days.length - 1 ? Commons.Color.accent
                    : Util.alpha(Commons.Color.popups.text, dayColumn.modelData.tokens > 0 ? 0.45 : 0.14)
                }
              }
              Label {
                width: parent.width
                dim: true
                horizontalAlignment: Text.AlignHCenter
                font.pixelSize: Style.font.caption
                text: root.dayLetter(dayColumn.modelData)
              }
              Label {
                width: parent.width
                dim: true
                horizontalAlignment: Text.AlignHCenter
                elide: Text.ElideNone
                font.pixelSize: Style.font.caption
                text: dayColumn.modelData.tokens > 0 ? root.tokensText(dayColumn.modelData.tokens) : ""
              }
            }
          }
        }
      }

      // Every model since the transcripts begin.
      Column {
        width: parent.width
        spacing: Style.space(4)
        visible: root.usage.models.length > 0

        Label { text: strings.t("allTime") }
        Repeater {
          model: root.usage.models
          Column {
            id: modelRow
            required property var modelData
            width: parent.width
            spacing: Style.space(1)
            Line {
              dim: true
              name: Model.modelName(modelRow.modelData.name)
              value: root.tokensText(modelRow.modelData.total)
            }
            Label {
              width: parent.width
              dim: true
              maximumLineCount: 2
              font.pixelSize: Style.font.caption
              text: strings.t("model.detail")
                .arg(root.tokensText(modelRow.modelData.input))
                .arg(root.tokensText(modelRow.modelData.output))
                .arg(root.tokensText(modelRow.modelData.cacheRead))
                .arg(root.tokensText(modelRow.modelData.cacheWrite))
            }
          }
        }
      }

      Label {
        width: parent.width
        dim: true
        maximumLineCount: 2
        font.pixelSize: Style.font.caption
        text: strings.t("footer").arg(root.updatedText())
      }
    }
  }
}
