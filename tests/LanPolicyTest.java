package app.qwenpulse.monitor;
final class LanPolicyTest {
  private static String k="abcdefghijklmnopqrstuv0123456789", http="http://192.168.1.2:8766", tls="https://192.168.1.2:8768";
  private static void ok(boolean x){if(!x)throw new AssertionError();}
  public static void main(String[] args){
    ok((http+"/#"+k).equals(LanPolicy.pairing(http+"/#"+k)));
    ok(LanPolicy.pairing("http://10.0.0.20:8767/#"+k)!=null);
    ok(LanPolicy.pairing(tls+"/#"+k)!=null);
    for(String z:new String[]{"http://8.8.8.8:8766/","http://127.0.0.1:8766/","http://192.168.01.2:8766/",
        "http://172.32.1.4:8767/","http://test.local:8766/","http://192.168.1.2:8768/","https://192.168.1.2:8767/",
        "file:///","http://abc@192.168.1.2:8766/","http://192.168.1.2:8766/?x=1","http://192.168.1.2:8766/%2f"}){
      ok(LanPolicy.pairing(z+"#"+k)==null);
    }
    ok(LanPolicy.request(tls+"/#"+k,tls+"/","GET",true));
    ok(LanPolicy.request(tls+"/#"+k,tls+"/api/history?window=45","GET",false));
    ok(LanPolicy.request(http+"/#"+k,http+"/stats","GET",false));
    ok(!LanPolicy.request(tls+"/#"+k,tls+"/stats","GET",true));
    ok(!LanPolicy.request(tls+"/#"+k,tls+"/#"+k+"x","GET",true));
    ok(LanPolicy.request(tls+"/#"+k,tls+"/api/models","POST",false));
    ok(!LanPolicy.request(http+"/#"+k,http+"/api/models","POST",false));
    ok(!LanPolicy.request(tls+"/#"+k,tls+"/api/models?x=1","POST",false));
    ok(!LanPolicy.request(tls+"/#"+k,tls+"/api/%6dodels","POST",false));
    ok(!LanPolicy.request(tls+"/#"+k,"http://192.168.1.2:8766/api/models","POST",false));
    ok(!LanPolicy.request(tls+"/#"+k,"https://others.example:8768/api/models","POST",false));
    ok(!LanPolicy.request(tls+"/#"+k,tls+"/proxy","GET",false));
    ok(!LanPolicy.request(tls+"/#"+k,tls+"/api/models","DELETE",false));
    System.out.println("LanPolicy tests passed: pairing, navigation, RFC1918, read-only HTTP, TLS-only POST, unsupported paths.");
  }
}