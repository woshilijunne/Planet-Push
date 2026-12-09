package com.planetpush.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public final class ConfigBackupTest {
    @Test
    public void exportsOnlyPortableFieldsAndNeverCredentialsOrSessionState() throws Exception {
        JSONObject watch = new JSONObject().put("id", "owner").put("groupId", "12345678901234567890")
                .put("authorId", "99988877766655544433").put("authorName", "Owner").put("source", "official")
                .put("enabled", true).put("supplementOnUpgrade", true).put("identity", "internal-identity")
                .put("token", "never-export-watch-secret");
        JSONObject current = new JSONObject().put("dailyBudget", 200).put("revision", 42).put("enabled", true)
                .put("pushChannel", "clawbot").put("watches", new JSONArray().put(watch))
                .put("PUSHPLUS_TOKEN", "never-export-push-secret").put("session", "never-export-session");
        String text = ConfigBackup.fromConfiguration(current.toString());
        JSONObject backup = new JSONObject(text);
        assertEquals(1, backup.getInt("version"));
        assertEquals("clawbot", backup.getString("pushChannel"));
        assertEquals("12345678901234567890", backup.getJSONArray("watches").getJSONObject(0).getString("groupId"));
        assertTrue(backup.getJSONArray("watches").getJSONObject(0).getBoolean("supplementOnUpgrade"));
        assertFalse(backup.has("enabled"));
        assertFalse(backup.has("revision"));
        assertFalse(text.contains("internal-identity"));
        assertFalse(text.contains("never-export"));
    }

    @Test
    public void legacyConfigurationRetainsDefaultChannelAndEmptyWatchList() throws Exception {
        String text = ConfigBackup.fromConfiguration("{\"dailyBudget\":150,\"watches\":[]}");
        JSONObject backup = new JSONObject(text);
        assertEquals("wechat", backup.getString("pushChannel"));
        assertEquals(150, backup.getInt("dailyBudget"));
        assertEquals(0, backup.getJSONArray("watches").length());
    }
}
