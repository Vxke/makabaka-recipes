package cn.makabaka.recipes;

import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.UUID;

/** Non-exported provider. Only the selected camera receives a short-lived grant for one random JPEG. */
public final class CameraProvider extends ContentProvider {
    private static final String AUTHORITY = "cn.makabaka.recipes.capture";
    private static final int GRANT = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    private static File directory(Context c) { return new File(c.getCacheDir(), "capture"); }

    private static File file(Context c, Uri uri) {
        if (uri == null || !"content".equals(uri.getScheme()) || !AUTHORITY.equals(uri.getAuthority())
                || uri.getEncodedPath() == null || !uri.getEncodedPath().matches("/[a-f0-9-]{36}[.]jpg")) return null;
        File image = new File(directory(c), uri.getLastPathSegment());
        return image.isFile() ? image : null;
    }

    static Uri create(Context c) throws IOException {
        File folder = directory(c);
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("Private cache unavailable");
        String name = UUID.randomUUID() + ".jpg";
        File image = new File(folder, name);
        if (!image.createNewFile()) throw new IOException("No capture file");
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(name).build();
    }

    static Intent intent(Uri image) {
        Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        capture.putExtra(MediaStore.EXTRA_OUTPUT, image);
        capture.setClipData(ClipData.newRawUri("菜谱照片", image));
        capture.addFlags(GRANT);
        return capture;
    }

    static boolean hasImage(Context c, Uri uri) {
        File image = file(c, uri);
        if (image == null || image.length() == 0 || image.length() > 48L * 1024 * 1024) return false;
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(image.getPath(), bounds);
        return bounds.outWidth > 0 && bounds.outHeight > 0 && "image/jpeg".equals(bounds.outMimeType);
    }

    static void release(Context c, Uri uri, boolean remove) {
        c.revokeUriPermission(uri, GRANT);
        File image = file(c, uri);
        if (remove && image != null) image.delete();
    }

    static void clean(Context c) {
        File[] old = directory(c).listFiles();
        if (old != null) for (File image : old) {
            if (image.getName().matches("[a-f0-9-]{36}[.]jpg")) image.delete();
        }
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return file(getContext(), uri) == null ? null : "image/jpeg"; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File image = file(getContext(), uri);
        if (image == null) throw new FileNotFoundException();
        int flags;
        switch (mode) {
            case "r": flags = ParcelFileDescriptor.MODE_READ_ONLY; break;
            case "w": case "wt":
                flags = ParcelFileDescriptor.MODE_WRITE_ONLY | ParcelFileDescriptor.MODE_TRUNCATE;
                break;
            case "rw": flags = ParcelFileDescriptor.MODE_READ_WRITE; break;
            case "rwt":
                flags = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_TRUNCATE;
                break;
            default: throw new FileNotFoundException();
        }
        return ParcelFileDescriptor.open(image, flags);
    }

    @Override public Cursor query(Uri uri, String[] columns, String selection, String[] args, String order) {
        File image = file(getContext(), uri);
        if (image == null) return null;
        if (columns == null) columns = new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(column)) row.add(image.getName());
            else if (OpenableColumns.SIZE.equals(column)) row.add(image.length());
            else row.add(null);
        }
        return cursor;
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
}
