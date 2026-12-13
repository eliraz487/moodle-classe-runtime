export function formatWidgetTypeLabel(value: string): string {
  const normalized = value.replaceAll("_", "-").trim();

  switch (normalized) {
    case "videoQuestion":
    case "video":
      return "וידאו";
    case "audio":
      return "אודיו";
    case "splitScreen":
    case "split-screen":
      return "מסך מפוצל";
    case "studentOpenQuestion":
    case "open-question":
      return "שאלה פתוחה";
    case "americanQuestion":
    case "multiple-choice":
      return "רב-ברירה";
    case "studentSekerQuestion":
    case "poll":
      return "סקר";
    case "studentSekerSlider":
    case "slider":
      return "סליידר";
    case "stickyNotes":
      return "פתקים";
    case "sharedTable":
      return "טבלה";
    case "wordBankWidget":
    case "word-bank":
      return "בנק מילים";
    case "groupMatchQuestion":
    case "studentItemMatchQuestion":
    case "matching":
      return "התאמות";
    case "textParagraph1Question":
    case "rich-text":
      return "טקסט";
    default:
      return normalized || "לא מזוהה";
  }
}
