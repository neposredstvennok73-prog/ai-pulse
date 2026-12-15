package app.qwenpulse.monitor;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class PhoneAlerts {
  private static final String CHANNEL="ai_pulse_local_alerts";
  private final NotificationManager notifications;
  private final Handler main;
  private final Context context;
  private final ExecutorService worker=Executors.newSingleThreadExecutor();
  private AlertState state;
  private Uri address;
  private int generation;
  private final Runnable tick=this::poll;

  PhoneAlerts(Context ctx,Handler main){
    this.main=main;this.context=ctx.getApplicationContext();
    notifications=ctx.getSystemService(NotificationManager.class);
  }

  void start(Uri paired){
    stop();
    if(paired==null || LanPolicy.pairing(paired.toString())==null || notifications==null || !notifications.areNotificationsEnabled())return;
    notifications.createNotificationChannel(new NotificationChannel(CHANNEL,"Состояние AI Pulse",NotificationManager.IMPORTANCE_DEFAULT));
    address=paired;state=new AlertState();main.post(tick);
  }
  void stop(){generation++;address=null;state=null;main.removeCallbacks(tick);}
  void close(){stop();worker.shutdownNow();}

  private void poll(){
    final Uri paired=address;
    if(paired==null)return;
    final int epoch=generation;
    worker.execute(()->{
      Reading result=read(paired);
      main.post(()->{
        if(epoch!=generation||state==null)return;
        if(result!=null&&result.authFailed)state=new AlertState();
        else{
          int events=result==null?state.missing():state.sample(SystemClock.elapsedRealtime(),System.currentTimeMillis(),result.finished,result.vramPercent);
          if((events&AlertState.DONE)!=0)emit(1,"Ответ готов","Локальная модель завершила ответ.");
          if((events&AlertState.VRAM)!=0)emit(2,"Видеопамять почти полная","Занято не меньше 92% видеопамяти.");
          if((events&AlertState.LOST)!=0)emit(3,"Связь с ПК потеряна","AI Pulse не смог обновить данные несколько раз подряд.");
        }
        main.postDelayed(tick,5000L);
      });
    });
  }
  private void emit(int id,String title,String body){
    if(!notifications.areNotificationsEnabled())return;
    try{
      notifications.notify(id,new Notification.Builder(context,CHANNEL)
        .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle(title).setContentText(body)
        .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).build());
    }catch(SecurityException ignored){}
  }
  private static final class Reading {
    boolean authFailed;long finished=-1;double vramPercent=Double.NaN;
  }
  private static final class InvalidKey extends Exception {}
  private static Reading read(Uri paired){
    try{
      JSONObject stats=get(paired,"/stats");
      if(stats==null||stats.optInt("schemaVersion")!=3)return null;
      Reading r=new Reading();
      JSONObject gpu=stats.optJSONObject("gpu");
      if(gpu!=null){
        double used=gpu.optDouble("used"),total=gpu.optDouble("total");
        if(total>0&&used>=0)r.vramPercent=100*used/total;
      }
      try{
        JSONObject history=get(paired,"/api/history?kind=runs&source=auto&window=45000");
        JSONArray rows=history==null?null:history.optJSONArray("runs");
        if(rows!=null){
          r.finished=0;
          for(int i=0;i<Math.min(100,rows.length());i++){
            JSONObject run=rows.optJSONObject(i);
            if(run!=null)r.finished=Math.max(r.finished,run.optLong("t",0));
          }
        }
      }catch(InvalidKey e){throw e;}catch(Exception ignored){}
      return r;
    }catch(InvalidKey ignored){Reading r=new Reading();r.authFailed=true;return r;}
    catch(Exception ignored){return null;}
  }
  private static JSONObject get(Uri paired,String path) throws Exception {
    URL url=new URL(paired.getScheme()+"://"+paired.getHost()+":"+paired.getPort()+path);
    HttpURLConnection conn=(HttpURLConnection)url.openConnection(Proxy.NO_PROXY);
    conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(1800);conn.setReadTimeout(1800);
    conn.setUseCaches(false);
    conn.setRequestProperty("Accept","application/json");
    conn.setRequestProperty("Authorization","Bearer "+paired.getFragment());
    try{
      int code=conn.getResponseCode();
      if(code==401||code==403)throw new InvalidKey();
      if(code!=200)return null;
      try(InputStream in=conn.getInputStream();ByteArrayOutputStream bytes=new ByteArrayOutputStream()){
        byte[] buf=new byte[4096];int n;
        long expiry=SystemClock.elapsedRealtime()+2500;
        while((n=in.read(buf))!=-1){
          if(bytes.size()+n>131072||SystemClock.elapsedRealtime()>expiry)return null;
          bytes.write(buf,0,n);
        }
        return new JSONObject(new String(bytes.toByteArray(),StandardCharsets.UTF_8));
      }
    }finally{conn.disconnect();}
  }
}
