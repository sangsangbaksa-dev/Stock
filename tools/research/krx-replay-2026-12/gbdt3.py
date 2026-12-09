import pandas as pd, numpy as np, lightgbm as lgb, gc
P,names=pd.read_pickle('/tmp/research/panel.pkl')
amt=P['Amount']; keep=amt.rolling(20,min_periods=20).median().max()>=4e8; keep=keep[keep].index
dates=P['Close'].index
def f(k): return P[k][keep].to_numpy(np.float32)
C,O,V,A,CH,MC=f('Close'),f('Open'),f('Volume'),f('Amount'),f('Changes'),f('Marcap')
codes=np.array(keep); dept=P['Dept'][keep].to_numpy(); del P; gc.collect()
common=np.array([c[-1]=='0' for c in codes])
badd=np.isin(dept,['SPAC(소속부없음)','관리종목(소속부없음)','투자주의환기종목(소속부없음)','외국기업(소속부없음)']); del dept
lim=np.where(dates<pd.Timestamp('2015-06-15'),0.155,0.305)[:,None].astype(np.float32)
with np.errstate(all='ignore'):
    base=C-CH; ret=np.where(base>0,C/base-1,np.nan).astype(np.float32)
    raw=np.full_like(C,np.nan); raw[1:]=C[1:]/C[:-1]-1
    badr=np.abs(ret)>lim; ret=np.where(badr,np.where(np.abs(raw)<=lim,raw,np.nan),ret).astype(np.float32)
    on=np.where((base>0)&(O>0),O/base-1,np.nan); on=np.where(np.abs(on)<=lim,on,np.nan).astype(np.float32)
    intra=np.where(O>0,C/O-1,np.nan); intra=np.where(np.abs(intra)<=2*lim,intra,np.nan).astype(np.float32)
del base,raw,badr,CH; gc.collect()
cs=np.nancumsum(np.log1p(np.nan_to_num(ret)),axis=0).astype(np.float64)
traded=V>0
T=len(dates); H=5; cost=43/1e4
def med20(i): return np.nanmedian(A[i-19:i+1],axis=0)
rows=[]
for i in range(260,T-H-1,5):
    am=med20(i); el=common&~badd[i]&(am>=4e8)&traded[i]&traded[i+1]&(O[i+1]>0)
    idx=np.where(el)[0]
    if len(idx)<50: continue
    lr=np.log1p(np.nan_to_num(ret[i-59:i+1,idx]))
    with np.errstate(all='ignore'):
        F={'r1':ret[i,idx],'r5':cs[i,idx]-cs[i-5,idx],'r20':cs[i,idx]-cs[i-20,idx],'mom':cs[i-21,idx]-cs[i-252,idx],
           'vol20':lr[-20:].std(0),'vol60':lr.std(0),'vr':V[i,idx]/V[i-20:i,idx].mean(0),'gap':on[i,idx],'intra':intra[i,idx],
           'hi20':cs[i,idx]-cs[i-19:i+1,idx].max(0),'lmc':np.log(MC[i,idx]),'lamt':np.log(am[idx])}
        fw=np.expm1(np.log1p(np.nan_to_num(intra[i+1,idx]))+cs[i+H,idx]-cs[i+1,idx])
    rr=ret[i-4:i+1,idx]; vv=V[i-4:i+1,idx]/np.stack([V[i-k-20:i-k,idx].mean(0) for k in range(4,-1,-1)])
    evt=np.nanmax((np.abs(rr)>=0.08)|((np.abs(rr)>=0.04)&(vv>=1.5)),axis=0)
    y=fw-np.nanmean(fw)
    df=pd.DataFrame(F); df['y']=y; df['evt']=evt; df['date']=dates[i]; df['big']=pd.Series(MC[i,idx]).rank(ascending=False).values<=200
    rows.append(df)
D=pd.concat(rows,ignore_index=True).replace([np.inf,-np.inf],np.nan)
fs=['r1','r5','r20','mom','vol20','vol60','vr','gap','intra','hi20','lmc','lamt']
D[fs]=D.groupby('date')[fs].rank(pct=True)
D=D.dropna(subset=['y']); print(len(D),flush=True)
out=[]; per=[]
for yr in range(2017,2027):
    tr=D[D.date<pd.Timestamp(f'{yr}-01-01')-pd.Timedelta(days=10)]; te=D[D.date.dt.year==yr].copy()
    mdl=lgb.LGBMRegressor(n_estimators=300,learning_rate=0.03,num_leaves=31,min_child_samples=500,subsample=0.8,subsample_freq=1,colsample_bytree=0.8,verbose=-1)
    mdl.fit(tr[fs],tr['y'].clip(-0.3,0.3)); te['p']=mdl.predict(te[fs])
    for grp,g in (('all',te),('top200',te[te.big])):
        top=g.sort_values('p').groupby('date').tail(10); bot=g.sort_values('p').groupby('date').head(10)
        ic=g.groupby('date')[['p','y']].corr(method='spearman').xs('p',level=1)['y'].mean()
        out.append(dict(year=yr,grp=grp,ic=round(ic,3),top_bp=round(top.y.mean()*1e4,1),top_net_bp=round((top.y.mean()-cost)*1e4,1),bot_bp=round(bot.y.mean()*1e4,1)))
        if grp=='all':
            per.append(top.groupby('date').y.mean())
            ne=g[~g.evt]; b2=ne.sort_values('p').groupby('date').head(10)
            out[-1].update(bot_evt_share=round(bot.evt.mean(),2),bot_nonevt_bp=round(b2.y.mean()*1e4,1),top_evt_share=round(top.evt.mean(),2),
              nonevt_top_net=round((ne.sort_values('p').groupby('date').tail(10).y.mean()-cost)*1e4,1))
R=pd.DataFrame(out); print(R.to_string()); print(R.groupby('grp')[['ic','top_bp','top_net_bp','bot_bp']].mean())
print(pd.Series(mdl.feature_importances_,index=fs).sort_values(ascending=False).to_string())
s=pd.concat(per); print('weekly top10 gross t',round(s.mean()/s.std()*np.sqrt(len(s)),2),'n',len(s))
