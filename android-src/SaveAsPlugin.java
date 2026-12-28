package app.localfileconverter;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Speichert Dateien aus dem App-Cache über die Android-Dialoge „Speichern unter“ und „Ordner auswählen“. */
@CapacitorPlugin(name = "SaveAs")
public class SaveAsPlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        String source = call.getString("source");
        String filename = call.getString("filename");
        if (source == null || filename == null) {
            call.reject("Datei fehlt.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mimeType", "application/octet-stream"));
        intent.putExtra(Intent.EXTRA_TITLE, filename);
        try {
            startActivityForResult(call, intent, "saveResult");
        } catch (ActivityNotFoundException e) {
            call.reject("Auf diesem Gerät gibt es keinen Speicherdialog.");
        }
    }

    @ActivityCallback
    private void saveResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri target = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || target == null) {
            finish(call, false);
            return;
        }
        String source = Uri.parse(call.getString("source")).getPath();
        execute(() -> {
            try {
                copy(source, target);
                finish(call, true);
            } catch (Exception e) {
                deleteIncomplete(target);
                call.reject("Datei konnte nicht gespeichert werden.", e);
            }
        });
    }

    /** Der Nutzer wählt einen Ordner, die Antwort ist leer, wenn er abbricht. */
    @PluginMethod
    public void pickFolder(PluginCall call) {
        try {
            startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "folderResult");
        } catch (ActivityNotFoundException e) {
            call.reject("Auf diesem Gerät gibt es keine Ordnerauswahl.");
        }
    }

    @ActivityCallback
    private void folderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri folder = result.getData() == null ? null : result.getData().getData();
        JSObject answer = new JSObject();
        if (result.getResultCode() == Activity.RESULT_OK && folder != null) answer.put("folder", folder.toString());
        call.resolve(answer);
    }

    /** Legt eine Datei im gewählten Ordner an. Gibt es den Namen schon, hängt Android eine Nummer an. */
    @PluginMethod
    public void saveToFolder(PluginCall call) {
        String folder = call.getString("folder");
        String source = call.getString("source");
        String filename = call.getString("filename");
        if (folder == null || source == null || filename == null) {
            call.reject("Datei fehlt.");
            return;
        }
        execute(() -> {
            Uri target = null;
            try {
                Uri tree = Uri.parse(folder);
                Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
                String mimeType = call.getString("mimeType", "application/octet-stream");
                target = DocumentsContract.createDocument(getContext().getContentResolver(), parent, mimeType, filename);
                if (target == null) throw new IOException("Datei konnte nicht angelegt werden");
                copy(Uri.parse(source).getPath(), target);
                call.resolve();
            } catch (Exception e) {
                if (target != null) deleteIncomplete(target);
                call.reject("Datei konnte nicht gespeichert werden.", e);
            }
        });
    }

    private void copy(String source, Uri target) throws IOException {
        try (
            InputStream in = new FileInputStream(cacheFile(source));
            OutputStream out = getContext().getContentResolver().openOutputStream(target)
        ) {
            if (out == null) throw new IOException("Kein Schreibzugriff");
            byte[] buffer = new byte[65536];
            int count;
            while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
        }
    }

    /** Nur Dateien aus dem App-Cache, damit niemand andere App-Dateien herauskopieren kann. */
    private File cacheFile(String source) throws IOException {
        File file = new File(source).getCanonicalFile();
        String cache = getContext().getCacheDir().getCanonicalPath() + File.separator;
        if (!file.getPath().startsWith(cache)) {
            throw new IOException("Datei liegt nicht im App-Cache");
        }
        return file;
    }

    private void deleteIncomplete(Uri target) {
        try {
            DocumentsContract.deleteDocument(getContext().getContentResolver(), target);
        } catch (Exception ignored) {
            // Nicht jeder Speicherort erlaubt das Löschen.
        }
    }

    private void finish(PluginCall call, boolean saved) {
        JSObject answer = new JSObject();
        answer.put("saved", saved);
        call.resolve(answer);
    }
}
