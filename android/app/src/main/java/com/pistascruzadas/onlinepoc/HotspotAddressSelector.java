package com.pistascruzadas.onlinepoc;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;

/** Conservative comparison of IPv4 interfaces before and after LOHS starts. */
final class HotspotAddressSelector {
    static final class Address {
        final String name;
        final String ip;
        Address(String name, String ip) { this.name = name; this.ip = ip; }
        String key() { return name + "=" + ip; }
        @Override public String toString() { return key(); }
    }
    static Address select(Collection<Address> before, Collection<Address> after) {
        List<Address> ap = new ArrayList<>(), wifi = new ArrayList<>();
        for (Address address : after) {
            boolean existed = false;
            for (Address old : before) if (old.key().equals(address.key()) || old.ip.equals(address.ip)) { existed = true; break; }
            if (existed) continue;
            String name = address.name.toLowerCase(Locale.ROOT);
            if (name.matches("(?:ap|softap|swlan)[a-z0-9_.-]*")) ap.add(address);
            else if (name.matches("(?:wlan|wifi|wlp)[a-z0-9_.-]*")) wifi.add(address);
        }
        if (!ap.isEmpty()) return ap.size() == 1 ? ap.get(0) : null;
        return wifi.size() == 1 ? wifi.get(0) : null;
    }
    private HotspotAddressSelector() {}
}
