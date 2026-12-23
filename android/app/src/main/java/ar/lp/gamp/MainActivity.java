package ar.lp.gamp;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LpUpdaterPlugin.class);
        registerPlugin(LpWidgetPlugin.class);
        // Android rehace la pantalla con el intent viejo: si había venido del widget, no volver a abrir el escáner.
        if (savedInstanceState != null && getIntent() != null) getIntent().setAction(Intent.ACTION_MAIN);
        super.onCreate(savedInstanceState);
        // "Atrás": si hay un diálogo abierto (la página agrega un paso al historial por cada uno), lo cierra.
        // Si no, sale de la app como siempre.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() == null ? null : getBridge().getWebView();
                // Con el historial entero y history.back(): canGoBack() y goBack() saltean los pasos que la página
                // agregó sin que la toquen (el escáner abierto desde el widget), y "Atrás" saldría de la app.
                if (webView != null && webView.copyBackForwardList().getCurrentIndex() > 0) {
                    webView.evaluateJavascript("history.back()", null);
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
