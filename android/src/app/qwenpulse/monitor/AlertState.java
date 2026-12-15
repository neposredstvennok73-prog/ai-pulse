package app.qwenpulse.monitor;

/** One foreground observation session. Receives telemetry, not user content. */
final class AlertState {
  static final int DONE=1, VRAM=2, LOST=4;
  private boolean connected, outage, full, baseline;
  private int failures, highSamples;
  private long lastRun, lastDoneNotice=-60000, lastVramNotice=-180000;
  int missing(){
    if(!connected)return 0;
    if(++failures>=3&&!outage){outage=true;return LOST;}
    return 0;
  }
  int sample(long elapsed, long now, long finished, double percentage){
    connected=true; failures=0; outage=false;
    int events=0;
    if(finished>=0){
      if(baseline&&finished>lastRun&&finished>=now-30000&&finished<=now+5000&&elapsed-lastDoneNotice>=10000){
        events|=DONE;lastDoneNotice=elapsed;
      }
      lastRun=Math.max(lastRun,finished);baseline=true;
    }
    if(Double.isFinite(percentage)&&percentage<=100){
      if(percentage>=92){
        if(++highSamples>=2&&!full&&elapsed-lastVramNotice>=180000){
          events|=VRAM;full=true;lastVramNotice=elapsed;
        }
      }else{
        highSamples=0;
        if(percentage<=85)full=false;
      }
    }else highSamples=0;
    return events;
  }
}
