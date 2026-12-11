package ar.lp.gamp;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lo que la interfaz no puede hacer sola: saber cuál es la última versión publicada en GitHub, bajar el APK nuevo
 * comprobado (AppUpdater) y abrir una página en el navegador. Igual que en LP Cine Vault.
 */
@CapacitorPlugin(name = "LpUpdater")
public class LpUpdaterPlugin extends Plugin {

    private final ExecutorService updates = Executors.newSingleThreadExecutor();
    private volatile boolean updating = false;

    /** { tag: "v0.1.15" }: la última versión publicada, de la redirección de github.com (sin el límite de la API). */
    @PluginMethod
    public void latestTag(PluginCall call) {
        updates.execute(() -> {
            try {
                JSObject result = new JSObject();
                result.put("tag", AppUpdater.latestTag());
                call.resolve(result);
            } catch (Exception e) {
                call.reject(e instanceof IOException && e.getMessage() != null ? e.getMessage() : "No se pudo consultar GitHub. Revisá la conexión.");
            }
        });
    }

    /**
     * { tag, notes }: la última versión y sus novedades, de version.json (sin la API de GitHub). notes queda vacío si
     * esa versión no trae version.json.
     */
    @PluginMethod
    public void latestRelease(PluginCall call) {
        updates.execute(() -> {
            try {
                String tag = AppUpdater.latestTag();
                AppUpdater.Release release = AppUpdater.fromManifest(tag);
                JSObject result = new JSObject();
                result.put("tag", tag);
                result.put("notes", release == null ? "" : release.notes);
                call.resolve(result);
            } catch (Exception e) {
                call.reject(e instanceof IOException && e.getMessage() != null ? e.getMessage() : "No se pudo consultar GitHub. Revisá la conexión.");
            }
        });
    }

    /**
     * "Actualizar ahora": baja el APK de la última versión, lo comprueba y abre el cartel de instalación de Android,
     * que siempre pide confirmar. Responde varias veces: { state: "progress", received, total } mientras baja y
     * { state: "installing", version } al abrir el cartel. Si Android todavía no deja que esta app instale, abre ese
     * ajuste y responde { state: "permission" }.
     */
    @PluginMethod(returnType = PluginMethod.RETURN_CALLBACK)
    public void installUpdate(PluginCall call) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()));
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(settings);
            JSObject result = new JSObject();
            result.put("state", "permission");
            call.resolve(result);
            return;
        }
        String current = currentVersion();
        if (current == null) {
            call.reject("Esta es una versión de desarrollo: no se actualiza sola.");
            return;
        }
        if (updating) {
            call.reject("Ya se está actualizando.");
            return;
        }
        updating = true;
        call.setKeepAlive(true);
        updates.execute(() -> {
            try {
                AppUpdater.Release release = AppUpdater.latest();
                if (!AppUpdater.isNewer(release.version, current)) throw new IOException("Ya tenés la última versión.");
                File dir = new File(context.getCacheDir(), "actualizacion");
                File[] old = dir.listFiles();
                if (old != null) for (File file : old) file.delete();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("No se pudo guardar el APK.");
                File apk = new File(dir, "LP-Gamp-" + release.version + ".apk");
                final int[] lastPercent = { -1 };
                AppUpdater.download(release, apk, (received, total) -> {
                    int percent = (int) (received * 100 / total);
                    if (percent == lastPercent[0]) return;
                    lastPercent[0] = percent;
                    JSObject progress = new JSObject();
                    progress.put("state", "progress");
                    progress.put("received", received);
                    progress.put("total", total);
                    call.resolve(progress);
                });
                Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(uri, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(install);
                JSObject result = new JSObject();
                result.put("state", "installing");
                result.put("version", release.version);
                call.setKeepAlive(false);
                call.resolve(result);
            } catch (Exception e) {
                android.util.Log.w("LpUpdater", "Actualización", e);
                call.setKeepAlive(false);
                String message = e instanceof IOException && e.getMessage() != null ? e.getMessage() : "No se pudo actualizar. Revisá la conexión a internet.";
                call.reject(message);
            } finally {
                updating = false;
            }
        });
    }

    /** La versión instalada, la que pone el workflow. Null si es de desarrollo. */
    private String currentVersion() {
        try {
            String name = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName;
            return name == null || name.contains("dev") ? null : name;
        } catch (Exception e) {
            return null;
        }
    }

    /** Abre una página de las versiones en GitHub. Cualquier otra dirección se rechaza. */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        String allowed = "https://github.com/" + AppUpdater.REPO + "/releases";
        if (!url.equals(allowed) && !url.startsWith(allowed + "/")) {
            call.reject("Dirección no permitida");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }
}
