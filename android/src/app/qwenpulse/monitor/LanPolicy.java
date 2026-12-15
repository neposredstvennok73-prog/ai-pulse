package app.qwenpulse.monitor;

import java.net.URI;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

final class LanPolicy {
  private static final Pattern KEY=Pattern.compile("[A-Za-z0-9_-]{20,90}");
  private static final Pattern IPV4=Pattern.compile("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}");
  private static final Set<String> READ=new HashSet<>(Arrays.asList(
    "/", "/stats", "/api/history", "/api/models", "/api/logs", "/api/sources", "/api/benchmark"));
  private static final Set<String> WRITE=new HashSet<>(Arrays.asList("/api/models","/api/sources","/api/benchmark"));
  private LanPolicy(){}

  static String pairing(String s){
    try {
      URI u=new URI(s.trim()); String host=u.getHost(), scheme=u.getScheme(), f=u.getRawFragment(), p=u.getRawPath();
      if(host==null||scheme==null||p==null||u.getRawUserInfo()!=null||u.getRawQuery()!=null||
        !("".equals(p)||"/".equals(p))||f==null||!KEY.matcher(f).matches()||!IPV4.matcher(host).matches()) return null;
      scheme=scheme.toLowerCase(Locale.ROOT);int port=u.getPort();
      if(!("http".equals(scheme)&&(port==8766||port==8767) || "https".equals(scheme)&&port==8768))return null;
      String[] parts=host.split("\\.");int[] n=new int[4];
      for(int i=0;i<4;i++){
        if(parts[i].length()>1&&parts[i].charAt(0)=='0')return null;
        n[i]=Integer.parseInt(parts[i]);if(n[i]<0||n[i]>255)return null;
      }
      if(!(n[0]==10||(n[0]==192&&n[1]==168)||(n[0]==172&&n[1]>=16&&n[1]<=31)))return null;
      return scheme+"://"+host+":"+port+"/#"+f;
    } catch (Exception ignored){return null;}
  }
  static boolean request(String rawOrigin,String raw,String method,boolean main){
    try{
      URI base=new URI(rawOrigin), u=new URI(raw);
      String p=u.getRawPath(),q=u.getRawQuery(),f=u.getRawFragment();
      if(p==null||p.length()>64||u.getRawUserInfo()!=null||u.getHost()==null||!u.getHost().equals(base.getHost())||
       !base.getScheme().equals(u.getScheme())||base.getPort()!=u.getPort())return false;
      if(main)return "GET".equals(method)&&"/".equals(p)&&q==null&&(f==null||f.equals(base.getRawFragment()));
      if(f!=null&&!"/".equals(p))return false;
      if(q!=null&&(q.length()>200||!p.startsWith("/api/")))return false;
      if("GET".equals(method))return READ.contains(p);
      return "https".equals(base.getScheme())&&base.getPort()==8768&&"POST".equals(method)&&q==null&&WRITE.contains(p);
    }catch(Exception ignored){return false;}
  }
}