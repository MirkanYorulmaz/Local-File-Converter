package app.localfileconverter;

import android.Manifest;
import android.os.Build;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Startet und beendet den {@link WorkService} aus index.html heraus. */
@CapacitorPlugin(name = "Background")
public class BackgroundPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        WorkService.start(getContext(), call.getString("text"));
        // Ohne Erlaubnis läuft der Dienst trotzdem, nur die Benachrichtigung fehlt
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getActivity().requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 0);
        }
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        WorkService.update(getContext(), call.getString("text"));
        call.resolve();
    }

    /** Mit Text bleibt eine Benachrichtigung über das Ergebnis stehen. */
    @PluginMethod
    public void stop(PluginCall call) {
        WorkService.stop(getContext(), call.getString("text"));
        call.resolve();
    }
}
