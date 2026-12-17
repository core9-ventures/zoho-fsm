package ai.core9.fieldserve;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.effect.Presentation;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.DefaultEncoderFactory;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.ProgressHolder;
import androidx.media3.transformer.Transformer;
import androidx.media3.transformer.VideoEncoderSettings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.common.collect.ImmutableList;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Picks a video (gallery or the phone's camera app) and shrinks it on the phone before the app saves it, so a
 * 90-110 MB clip from the camera app becomes about 8-12 MB. Uses Android's own hardware video encoder through
 * AndroidX Media3 Transformer, so it works without a signal. The result is a file in the app's cache that the web
 * layer reads once and then removes.
 */
@UnstableApi
@CapacitorPlugin(
    name = "VideoCompress",
    permissions = { @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }) }
)
public class VideoCompressPlugin extends Plugin {

    /** Smaller videos are kept as they are. */
    private static final long COMPRESS_ABOVE_BYTES = 15L * 1024 * 1024;
    /** The short side of the result (720p). */
    private static final int SHORT_SIDE = 720;
    /** About 7.5 MB for 30 seconds of video. */
    private static final int VIDEO_BITRATE = 2_000_000;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void pick(PluginCall call) {
        if ("camera".equals(call.getString("source")) && getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "cameraAnswered");
            return;
        }
        openPicker(call);
    }

    @PermissionCallback
    private void cameraAnswered(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) openPicker(call);
        else call.reject("The camera is not allowed for FieldServe. Allow it in the phone's settings.", "CAMERA_DENIED");
    }

    private void openPicker(PluginCall call) {
        Intent intent;
        if ("camera".equals(call.getString("source"))) {
            intent = new Intent(MediaStore.ACTION_VIDEO_CAPTURE);
            Integer max = call.getInt("maxSeconds");
            if (max != null && max > 0) intent.putExtra(MediaStore.EXTRA_DURATION_LIMIT, max);
        } else {
            intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.setType("video/*");
            intent.addCategory(Intent.CATEGORY_OPENABLE);
        }
        try {
            startActivityForResult(call, intent, "picked");
        } catch (Exception e) {
            call.reject("No app on this phone can " + ("camera".equals(call.getString("source")) ? "record" : "choose") + " a video.", "NO_APP");
        }
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri uri = data != null ? data.getData() : null;
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            JSObject r = new JSObject();
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        io.execute(() -> prepare(call, uri));
    }

    /** Reads the video's length and size, then keeps it as it is or shrinks it. Runs off the main thread. */
    private void prepare(PluginCall call, Uri uri) {
        long originalSize = sizeOf(uri);
        double seconds = 0;
        int width = 0;
        int height = 0;
        MediaMetadataRetriever meta = new MediaMetadataRetriever();
        try {
            meta.setDataSource(getContext(), uri);
            seconds = parse(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)) / 1000.0;
            width = (int) parse(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            height = (int) parse(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            int rotation = (int) parse(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION));
            if (rotation == 90 || rotation == 270) {
                int t = width;
                width = height;
                height = t;
            }
        } catch (Exception e) {
            call.reject("This file could not be read as a video.", "NOT_A_VIDEO");
            return;
        } finally {
            try {
                meta.release();
            } catch (Exception ignored) {}
        }

        Integer max = call.getInt("maxSeconds");
        if (max != null && max > 0 && seconds > max + 0.5) {
            JSObject r = new JSObject();
            r.put("tooLong", true);
            r.put("seconds", seconds);
            call.resolve(r);
            return;
        }

        File dir = new File(getContext().getCacheDir(), "videos");
        if (!dir.exists() && !dir.mkdirs()) {
            call.reject("The phone has no room to prepare the video.", "NO_SPACE");
            return;
        }
        File out = new File(dir, "video-" + System.currentTimeMillis() + ".mp4");

        if (originalSize > 0 && originalSize <= COMPRESS_ABOVE_BYTES) {
            keepOriginal(call, uri, out, originalSize, seconds);
            return;
        }
        final double length = seconds;
        final int w = width;
        final int h = height;
        main.post(() -> compress(call, uri, out, originalSize, length, w, h));
    }

    /** Media3 Transformer must be started and used on a thread with a Looper: the main one. */
    private void compress(PluginCall call, Uri uri, File out, long originalSize, double seconds, int width, int height) {
        ImmutableList.Builder<androidx.media3.common.Effect> effects = ImmutableList.builder();
        int shortSide = Math.min(width, height);
        if (shortSide > SHORT_SIDE) {
            double scale = (double) SHORT_SIDE / shortSide;
            effects.add(Presentation.createForWidthAndHeight(even(width * scale), even(height * scale), Presentation.LAYOUT_SCALE_TO_FIT));
        }
        EditedMediaItem item = new EditedMediaItem.Builder(MediaItem.fromUri(uri))
            .setEffects(new Effects(ImmutableList.of(), effects.build()))
            .build();

        final Runnable[] poll = new Runnable[1];
        Transformer transformer = new Transformer.Builder(getContext())
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .setEncoderFactory(
                new DefaultEncoderFactory.Builder(getContext())
                    .setRequestedVideoEncoderSettings(new VideoEncoderSettings.Builder().setBitrate(VIDEO_BITRATE).build())
                    .setEnableFallback(true)
                    .build()
            )
            .addListener(
                new Transformer.Listener() {
                    @Override
                    public void onCompleted(Composition composition, ExportResult exportResult) {
                        main.removeCallbacks(poll[0]);
                        if (originalSize > 0 && out.length() >= originalSize) {
                            // Shrinking did not help (an already small file): keep the original.
                            out.delete();
                            io.execute(() -> keepOriginal(call, uri, out, originalSize, seconds));
                            return;
                        }
                        done(call, out, originalSize, seconds, true);
                    }

                    @Override
                    public void onError(Composition composition, ExportResult exportResult, ExportException e) {
                        main.removeCallbacks(poll[0]);
                        out.delete();
                        call.reject("The video could not be compressed on this phone: " + e.getMessage(), "COMPRESS_FAILED");
                    }
                }
            )
            .build();

        // Progress for the "Compressing video… 45%" message.
        ProgressHolder progress = new ProgressHolder();
        poll[0] = () -> {
            if (transformer.getProgress(progress) == Transformer.PROGRESS_STATE_AVAILABLE) {
                JSObject p = new JSObject();
                p.put("percent", progress.progress);
                notifyListeners("progress", p);
            }
            main.postDelayed(poll[0], 400);
        };
        try {
            transformer.start(item, out.getAbsolutePath());
            main.postDelayed(poll[0], 400);
        } catch (Exception e) {
            call.reject("The video could not be compressed on this phone: " + e.getMessage(), "COMPRESS_FAILED");
        }
    }

    /** Copies the chosen video unchanged into the cache (it is already small enough). */
    private void keepOriginal(PluginCall call, Uri uri, File out, long originalSize, double seconds) {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
            if (in == null) throw new IllegalStateException("no stream");
            byte[] buf = new byte[256 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
        } catch (Exception e) {
            out.delete();
            call.reject("The video could not be read from the phone.", "READ_FAILED");
            return;
        }
        String type = getContext().getContentResolver().getType(uri);
        done(call, out, originalSize > 0 ? originalSize : out.length(), seconds, false, type);
    }

    private void done(PluginCall call, File out, long originalSize, double seconds, boolean compressed) {
        done(call, out, originalSize, seconds, compressed, "video/mp4");
    }

    private void done(PluginCall call, File out, long originalSize, double seconds, boolean compressed, String type) {
        JSObject r = new JSObject();
        r.put("path", out.getAbsolutePath());
        r.put("size", out.length());
        r.put("originalSize", originalSize);
        r.put("seconds", seconds);
        r.put("compressed", compressed);
        r.put("mimeType", type != null && type.startsWith("video/") ? type : "video/mp4");
        call.resolve(r);
    }

    /** Deletes a file this plugin made, once the app has read it. */
    @PluginMethod
    public void remove(PluginCall call) {
        String path = call.getString("path");
        File dir = new File(getContext().getCacheDir(), "videos");
        if (path != null) {
            File f = new File(path);
            File parent = f.getParentFile();
            if (parent != null && parent.getAbsolutePath().equals(dir.getAbsolutePath())) f.delete();
        }
        call.resolve();
    }

    private long sizeOf(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
        } catch (Exception ignored) {}
        return -1;
    }

    private static double parse(String v) {
        try {
            return v == null ? 0 : Double.parseDouble(v);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static int even(double v) {
        int n = (int) Math.round(v);
        return n % 2 == 0 ? n : n + 1;
    }
}
