import { Editor } from "@tinymce/tinymce-react";
import "tinymce/tinymce";
import "tinymce/icons/default";
import "tinymce/models/dom";
import "tinymce/plugins/code";
import "tinymce/plugins/fullscreen";
import "tinymce/plugins/image";
import "tinymce/plugins/link";
import "tinymce/plugins/lists";
import "tinymce/plugins/media";
import "tinymce/plugins/preview";
import "tinymce/plugins/table";
import "tinymce/skins/content/default/content.min.css";
import "tinymce/skins/ui/oxide/skin.min.css";
import "tinymce/themes/silver";

type EmbeddedHtmlEditorProps = {
  value: string;
  onChange: (value: string) => void;
  minHeight?: number;
  className?: string;
};

const TINYMCE_LICENSE_KEY =
  typeof import.meta !== "undefined"
    ? String(import.meta.env.VITE_TINYMCE_LICENSE_KEY ?? "gpl").trim() || "gpl"
    : "gpl";

export function EmbeddedHtmlEditor(props: EmbeddedHtmlEditorProps) {
  return (
    <div className={props.className ?? "embedded-html-editor"}>
      <Editor
        licenseKey={TINYMCE_LICENSE_KEY}
        value={props.value}
        onEditorChange={(nextValue, editor) => {
          if (!editor.isDirty()) {
            return;
          }

          props.onChange(nextValue);
        }}
        init={{
          directionality: "rtl",
          height: props.minHeight ?? 220,
          content_css: "/editor-content.css",
          menubar: false,
          branding: false,
          promotion: false,
          plugins: [
            "lists",
            "link",
            "image",
            "media",
            "table",
            "code",
            "fullscreen",
            "preview",
          ],
          toolbar:
            "undo redo | blocks | bold italic underline | alignright aligncenter alignleft | bullist numlist | link image media | code preview fullscreen",
          block_formats: "פסקה=p; כותרת 2=h2; כותרת 3=h3; כותרת 4=h4; pre=pre",
          valid_elements: "*[*]",
          extended_valid_elements:
            "script[src|async|defer|type|charset],iframe[src|frameborder|style|scrolling|class|width|height|name|align|allow|allowfullscreen|loading|referrerpolicy|sandbox],embed[*],object[*],param[*],source[*],video[*],audio[*]",
          verify_html: false,
          convert_urls: false,
          relative_urls: false,
          remove_script_host: false,
        }}
      />
    </div>
  );
}
