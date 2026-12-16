package app.qwenpulse.monitor;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

final class LanDiscovery {
  static final int PORT=8769;
  static final String VERSION="AI-PULSE-D1";
  private static final SecureRandom RANDOM=new SecureRandom();
  interface SocketBinder { void bind(DatagramSocket socket) throws IOException; }
  private LanDiscovery(){}
  static String hex(byte[] bytes){
    final String digits="0123456789abcdef";
    StringBuilder out=new StringBuilder(bytes.length*2);
    for(byte b:bytes){out.append(digits.charAt((b&255)>>4));out.append(digits.charAt(b&15));}
    return out.toString();
  }
  static String mac(String key,String text) throws Exception{
    Mac m=Mac.getInstance("HmacSHA256");
    m.init(new SecretKeySpec(key.getBytes(StandardCharsets.US_ASCII),"HmacSHA256"));
    return hex(m.doFinal(text.getBytes(StandardCharsets.US_ASCII)));
  }
  static String request(String key,String nonce) throws Exception{
    String q=VERSION+" Q "+nonce;
    return q+" "+mac(key,q);
  }
  static String accept(String key,String nonce,String former,String local,String source,String message) throws Exception{
    if(former==null||!former.startsWith("http://")||message.length()>224)return null;
    String[] x=message.split(" ",-1);
    if(x.length!=7||!VERSION.equals(x[0])||!"A".equals(x[1])||!nonce.equals(x[2])||
       !source.equals(x[3])||!local.equals(x[5])||!x[6].matches("[0-9a-f]{64}"))return null;
    if(!("8766".equals(x[4])||"8767".equals(x[4])))return null;
    String candidate=LanPolicy.pairing("http://"+x[3]+":"+x[4]+"/#"+key);
    if(candidate==null||candidate.equals(former))return null;
    if(!candidate.substring(0,candidate.lastIndexOf('#')).startsWith("http://"+source+":"))return null;
    int boundary=local.lastIndexOf('.');
    if(boundary<0||!source.startsWith(local.substring(0,boundary+1)))return null;
    String expected=mac(key,message.substring(0,message.lastIndexOf(' ')));
    return MessageDigest.isEqual(expected.getBytes(StandardCharsets.US_ASCII),x[6].getBytes(StandardCharsets.US_ASCII))?candidate:null;
  }
  static String find(String former,Inet4Address local,SocketBinder binder){
    String old=LanPolicy.pairing(former);
    if(old==null||!old.startsWith("http://"))return null;
    try(DatagramSocket socket=new DatagramSocket(null)){
      String key=URI.create(old).getRawFragment(),ip=local.getHostAddress();
      byte[] random=new byte[16];RANDOM.nextBytes(random);String nonce=hex(random);
      byte[] query=request(key,nonce).getBytes(StandardCharsets.US_ASCII);
      socket.setBroadcast(true);
      socket.bind(new InetSocketAddress(local,0));
      // Some Android builds deny forcing a socket onto a Wi-Fi Network. Keep the local
      // Wi-Fi source address, but let Android apply its normal routing policy in that case.
      try{binder.bind(socket);}catch(java.net.SocketException denied){/* use the OS route */}
      InetAddress directed=InetAddress.getByName(ip.substring(0,ip.lastIndexOf('.')+1)+"255");
      InetAddress limited=InetAddress.getByName("255.255.255.255");
      for(InetAddress dest:new InetAddress[]{directed,limited}){
        try{socket.send(new DatagramPacket(query,query.length,dest,PORT));}catch(IOException ignored){}
      }
      byte[] buffer=new byte[225];
      long deadline=System.nanoTime()+1_500_000_000L;
      for(int i=0;i<32;i++){
        int remaining=(int)((deadline-System.nanoTime())/1_000_000L);if(remaining<=0)return null;
        socket.setSoTimeout(remaining);
        DatagramPacket packet=new DatagramPacket(buffer,buffer.length);
        try{socket.receive(packet);}catch(SocketTimeoutException timeout){return null;}
        if(packet.getPort()!=PORT||!(packet.getAddress() instanceof Inet4Address))continue;
        String answer=accept(key,nonce,old,ip,packet.getAddress().getHostAddress(),new String(packet.getData(),0,packet.getLength(),StandardCharsets.US_ASCII));
        if(answer!=null)return answer;
      }
    }catch(Exception ignored){}
    return null;
  }
}
