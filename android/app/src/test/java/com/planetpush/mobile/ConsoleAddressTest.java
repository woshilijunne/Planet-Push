package com.planetpush.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

public final class ConsoleAddressTest {
    @Test
    public void normalizesHttpsServiceRoot() {
        assertEquals("https://example.com", ConsoleAddress.normalize(" HTTPS://Example.COM:443/ "));
        assertEquals("https://example.com:8443", ConsoleAddress.normalize("https://example.com:8443"));
    }

    @Test
    public void rejectsAnythingOtherThanAnHttpsServiceRoot() {
        for (String value : new String[]{"", "http://example.com", "https://user@example.com",
                "https://example.com/admin", "https://example.com/?token=secret", "https://example.com/#login",
                "https://example.com\\@evil.example", "javascript:alert(1)"}) {
            try {
                ConsoleAddress.normalize(value);
                fail("Accepted invalid service address: " + value);
            } catch (IllegalArgumentException expected) { }
        }
    }

    @Test
    public void keepsNavigationOnTheConfiguredOrigin() {
        assertTrue(ConsoleAddress.contains("https://example.com", "https://EXAMPLE.com:443/admin/config"));
        assertFalse(ConsoleAddress.contains("https://example.com", "https://example.com.evil.test/"));
        assertFalse(ConsoleAddress.contains("https://example.com", "https://example.com:8443/"));
        assertFalse(ConsoleAddress.contains("https://example.com", "file:///etc/passwd"));
    }

    @Test
    public void acceptsOnlySameOriginBlobExports() {
        assertTrue(ConsoleAddress.isBackupBlob("https://example.com", "blob:https://example.com/1234"));
        assertFalse(ConsoleAddress.isBackupBlob("https://example.com", "blob:https://evil.example/1234"));
        assertFalse(ConsoleAddress.isBackupBlob("https://example.com", "data:application/json,{}"));
    }
}
