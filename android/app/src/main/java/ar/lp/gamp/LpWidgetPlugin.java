package ar.lp.gamp;

import android.content.Intent;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Le cuenta a la pantalla que se tocó un botón del widget. El pedido queda guardado hasta que la pantalla lo toma (al
 * abrir la app, la página todavía no cargó); si ya estaba abierta, se entera por el evento "lpWidget".
 */
@CapacitorPlugin(name = "LpWidget")
public class LpWidgetPlugin extends Plugin {

    private String mode = null;

    /** También llega acá el intent con el que se abrió la app (BridgeActivity lo pasa al arrancar). */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        // Volver desde "Recientes" repite el último intent: no es un toque nuevo.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String asked = ScanWidget.ACTION_USE.equals(intent.getAction()) ? "use"
            : ScanWidget.ACTION_BUY.equals(intent.getAction()) ? "buy" : null;
        if (asked == null) return;
        synchronized (this) { mode = asked; }
        getBridge().triggerWindowJSEvent("lpWidget");
    }

    /** { mode: "use" | "buy" } si se tocó el widget, una sola vez. Si no, vacío. */
    @PluginMethod
    public void take(PluginCall call) {
        JSObject result = new JSObject();
        synchronized (this) {
            if (mode != null) result.put("mode", mode);
            mode = null;
        }
        call.resolve(result);
    }

    /** Al salir del escáner abierto desde el widget: vuelve a la pantalla de inicio. Lo cargado se termina de guardar. */
    @PluginMethod
    public void leave(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            getActivity().moveTaskToBack(true);
            call.resolve();
        });
    }
}
