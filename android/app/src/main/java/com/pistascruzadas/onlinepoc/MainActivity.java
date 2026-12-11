package com.pistascruzadas.onlinepoc;
import android.os.Bundle;
import androidx.core.view.WindowCompat;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocalHotspotPlugin.class);
        super.onCreate(savedInstanceState);
        applyStatusBar();
    }
    private void applyStatusBar() {
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(true);
    }
    @Override public void onResume() {
        super.onResume();
        applyStatusBar();
    }
}
