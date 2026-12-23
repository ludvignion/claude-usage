import QtQuick
import qs.Commons

// A name on the reading side and its figure on the other.
Item {
  id: line
  property string name: ""
  property string value: ""
  property bool dim: false
  property bool bold: false
  width: parent ? parent.width : 0
  implicitHeight: Math.max(nameLabel.implicitHeight, valueLabel.implicitHeight)
  height: implicitHeight

  Label {
    id: nameLabel
    anchors.left: parent.left
    anchors.right: valueLabel.left
    anchors.rightMargin: Style.space(8)
    text: line.name
    dim: line.dim
    font.bold: line.bold
  }
  Label {
    id: valueLabel
    anchors.right: parent.right
    text: line.value
    dim: line.dim
  }
}
