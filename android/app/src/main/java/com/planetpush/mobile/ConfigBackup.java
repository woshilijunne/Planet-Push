package com.planetpush.mobile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class ConfigBackup {
    private static final String[] WATCH_FIELDS = {
            "id", "groupId", "authorId", "authorName", "groupName", "source", "enabled", "supplementOnUpgrade"
    };

    private ConfigBackup() {}

    static String fromConfiguration(String json) throws JSONException {
        JSONObject configuration = new JSONObject(json);
        JSONArray watches = configuration.getJSONArray("watches");
        if (watches.length() > 10) throw new JSONException("Too many watches.");
        JSONArray safeWatches = new JSONArray();
        for (int index = 0; index < watches.length(); index++) {
            JSONObject watch = watches.getJSONObject(index);
            JSONObject safeWatch = new JSONObject();
            for (String field : WATCH_FIELDS) {
                if (watch.has(field)) safeWatch.put(field, watch.get(field));
            }
            safeWatches.put(safeWatch);
        }
        JSONObject backup = new JSONObject();
        backup.put("version", 1);
        backup.put("dailyBudget", configuration.getInt("dailyBudget"));
        backup.put("pushChannel", configuration.optString("pushChannel", "wechat"));
        backup.put("watches", safeWatches);
        return backup.toString(2);
    }
}
