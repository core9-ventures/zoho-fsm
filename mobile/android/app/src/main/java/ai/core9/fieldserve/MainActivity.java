package ai.core9.fieldserve;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own native plugin (not from npm): shrinks videos on the phone before they are saved.
        registerPlugin(VideoCompressPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
