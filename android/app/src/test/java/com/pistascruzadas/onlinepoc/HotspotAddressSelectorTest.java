package com.pistascruzadas.onlinepoc;
import org.junit.Test;
import static org.junit.Assert.*;
import java.util.Arrays;
import java.util.Collections;
public class HotspotAddressSelectorTest {
    private final HotspotAddressSelector.Address old = new HotspotAddressSelector.Address("wlan0", "192.168.0.11");
    private final HotspotAddressSelector.Address ap = new HotspotAddressSelector.Address("ap0", "192.168.44.1");
    private final HotspotAddressSelector.Address wifi = new HotspotAddressSelector.Address("wlan1", "192.168.55.1");
    @Test public void newAp() { assertSame(ap, HotspotAddressSelector.select(Collections.singletonList(old), Arrays.asList(old,ap))); }
    @Test public void newWifi() { assertSame(wifi, HotspotAddressSelector.select(Collections.singletonList(old), Arrays.asList(old,wifi))); }
    @Test public void prefersAp() { assertSame(ap, HotspotAddressSelector.select(Collections.singletonList(old), Arrays.asList(old,ap,wifi))); }
    @Test public void oldOnly() { assertNull(HotspotAddressSelector.select(Collections.singletonList(old), Collections.singletonList(old))); }
    @Test public void cellularExcluded() { assertNull(HotspotAddressSelector.select(Collections.singletonList(old), Arrays.asList(old,new HotspotAddressSelector.Address("rmnet0","10.1.1.1")))); }
    @Test public void ambiguousAp() { assertNull(HotspotAddressSelector.select(Collections.singletonList(old), Arrays.asList(old,ap,new HotspotAddressSelector.Address("ap1","192.168.45.1")))); }
    @Test public void existingIpExcluded() { assertNull(HotspotAddressSelector.select(Collections.singletonList(old), Collections.singletonList(new HotspotAddressSelector.Address("ap0",old.ip)))); }
}
