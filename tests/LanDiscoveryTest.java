package app.qwenpulse.monitor;

public final class LanDiscoveryTest {
  private static void check(boolean ok){if(!ok)throw new AssertionError();}
  public static void main(String[] args) throws Exception{
    String key="0123456789abcdefghijklmnopqrstuv", nonce="0123456789abcdeffedcba9876543210",
      local="192.168.40.20", host="192.168.40.12",
      prior="http://192.168.40.8:8767/#"+key, want="http://"+host+":8767/#"+key;
    check(args[0].equals(LanDiscovery.request(key,nonce)));
    String response=args[1];
    check(want.equals(LanDiscovery.accept(key,nonce,prior,local,host,response)));
    check(LanDiscovery.accept(key,nonce,prior,local,"192.168.40.13",response)==null);
    check(LanDiscovery.accept(key,nonce,prior,"192.168.40.21",host,response)==null);
    check(LanDiscovery.accept(key,nonce,prior,local,host,response.replace("8767","8768"))==null);
    check(LanDiscovery.accept(key,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",prior,local,host,response)==null);
    check(LanDiscovery.accept(key,nonce,want,local,host,response)==null);
    check(LanDiscovery.accept(key,nonce,"https://192.168.40.8:8768/#"+key,local,host,response)==null);
    check(LanDiscovery.accept("x"+key,nonce,prior,local,host,response)==null);
    System.out.println("Java verifies Node discovery packets and rejects altered identities, keys, nonces and ports.");
  }
}
