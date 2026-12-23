import QtQuick
import qs.Commons
import qs.Commons as Commons

// Every string the plugin draws goes through here: plain text, never markup.
Text {
  property bool dim: false
  textFormat: Text.PlainText
  color: dim ? Util.alpha(Commons.Color.popups.text, 0.6) : Commons.Color.popups.text
  font.family: Style.font.family
  font.pixelSize: Style.font.body
  elide: Text.ElideRight
  wrapMode: Text.Wrap
  maximumLineCount: 1
}
