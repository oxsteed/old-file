import {useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
// Route-local copy distinguishes package delivery from actual goods received.
const copy={
 en:['Confirm merchandise received','Confirm each listed quantity only if actually received. If anything is missing or damaged, contact support instead.','I received this quantity','Receipt confirmed','Receipt cannot be confirmed. Review the order or contact support.','Contact support'],
 fr:['Confirmer la réception des articles','Confirmez chaque quantité uniquement si vous l’avez reçue. S’il manque un article ou s’il est endommagé, contactez l’assistance.','J’ai reçu cette quantité','Réception confirmée','Impossible de confirmer la réception. Vérifiez la commande ou contactez l’assistance.','Contacter l’assistance'],
 ht:['Konfime machandiz ou resevwa','Konfime chak kantite sèlman si ou resevwa li. Si yon bagay manke oswa domaje, kontakte sipò pito.','Mwen resevwa kantite sa a','Resepsyon konfime','Pa kapab konfime resepsyon an. Verifye kòmann nan oswa kontakte sipò.','Kontakte sipò'],
 es:['Confirmar artículos recibidos','Confirma cada cantidad solo si la recibiste. Si falta algo o está dañado, contacta con soporte.','Recibí esta cantidad','Recepción confirmada','No se pudo confirmar la recepción. Revisa el pedido o contacta con soporte.','Contactar con soporte'],
 pt:['Confirmar os artigos recebidos','Confirme cada quantidade apenas se a recebeu. Se faltar algo ou estiver danificado, contacte o suporte.','Recebi esta quantidade','Receção confirmada','Não foi possível confirmar a receção. Reveja o pedido ou contacte o suporte.','Contactar o suporte'],
 ar:['تأكيد استلام البضائع','أكد كل كمية فقط إذا استلمتها بالفعل. إذا كان شيء مفقودًا أو تالفًا، فاتصل بالدعم بدلاً من ذلك.','استلمت هذه الكمية','تم تأكيد الاستلام','تعذر تأكيد الاستلام. راجع الطلب أو اتصل بالدعم.','اتصل بالدعم'],
 bn:['পণ্য প্রাপ্তি নিশ্চিত করুন','বাস্তবে পেয়ে থাকলেই প্রতিটি পরিমাণ নিশ্চিত করুন। কিছু অনুপস্থিত বা ক্ষতিগ্রস্ত হলে সহায়তার সঙ্গে যোগাযোগ করুন।','আমি এই পরিমাণ পেয়েছি','প্রাপ্তি নিশ্চিত হয়েছে','প্রাপ্তি নিশ্চিত করা যায়নি। অর্ডার দেখুন বা সহায়তার সঙ্গে যোগাযোগ করুন।','সহায়তার সঙ্গে যোগাযোগ করুন'],
 de:['Warenerhalt bestätigen','Bestätigen Sie jede Menge nur, wenn Sie sie erhalten haben. Fehlt etwas oder ist es beschädigt, wenden Sie sich an den Support.','Ich habe diese Menge erhalten','Erhalt bestätigt','Der Erhalt konnte nicht bestätigt werden. Prüfen Sie die Bestellung oder kontaktieren Sie den Support.','Support kontaktieren'],
 hi:['माल प्राप्ति की पुष्टि करें','प्रत्येक मात्रा की पुष्टि तभी करें जब वह वास्तव में मिली हो। कुछ गायब या क्षतिग्रस्त है तो सहायता से संपर्क करें।','मुझे यह मात्रा मिली','प्राप्ति की पुष्टि हुई','प्राप्ति की पुष्टि नहीं हो सकी। ऑर्डर देखें या सहायता से संपर्क करें।','सहायता से संपर्क करें'],
 id:['Konfirmasi barang diterima','Konfirmasikan setiap jumlah hanya jika benar-benar diterima. Jika ada barang hilang atau rusak, hubungi dukungan.','Saya menerima jumlah ini','Penerimaan dikonfirmasi','Penerimaan tidak dapat dikonfirmasi. Periksa pesanan atau hubungi dukungan.','Hubungi dukungan'],
 it:['Conferma ricezione della merce','Conferma ogni quantità solo se l’hai ricevuta. Se manca qualcosa o è danneggiato, contatta l’assistenza.','Ho ricevuto questa quantità','Ricezione confermata','Impossibile confermare la ricezione. Controlla l’ordine o contatta l’assistenza.','Contatta l’assistenza'],
 ja:['商品の受領を確認','実際に受け取った数量だけを確認してください。不足や破損があればサポートに連絡してください。','この数量を受け取りました','受領を確認しました','受領を確認できません。注文を確認するかサポートに連絡してください。','サポートに連絡'],
 ko:['상품 수령 확인','실제로 받은 수량만 확인하세요. 누락되거나 손상된 상품은 지원팀에 문의하세요.','이 수량을 받았습니다','수령 확인됨','수령을 확인할 수 없습니다. 주문을 확인하거나 지원팀에 문의하세요.','지원팀 문의'],
 ru:['Подтвердить получение товаров','Подтверждайте количество только фактически полученных товаров. При недостаче или повреждении обратитесь в поддержку.','Я получил(а) это количество','Получение подтверждено','Не удалось подтвердить получение. Проверьте заказ или обратитесь в поддержку.','Связаться с поддержкой'],
 sw:['Thibitisha bidhaa ulizopokea','Thibitisha kila kiasi ikiwa umepokea kweli. Ikiwa bidhaa imepungua au kuharibika, wasiliana na usaidizi.','Nimepokea kiasi hiki','Upokeaji umethibitishwa','Imeshindwa kuthibitisha upokeaji. Kagua oda au wasiliana na usaidizi.','Wasiliana na usaidizi'],
 th:['ยืนยันว่าได้รับสินค้า','ยืนยันแต่ละจำนวนเมื่อได้รับจริงเท่านั้น หากสินค้าขาดหรือเสียหาย โปรดติดต่อฝ่ายสนับสนุน','ฉันได้รับจำนวนนี้','ยืนยันการรับสินค้าแล้ว','ไม่สามารถยืนยันการรับสินค้าได้ ตรวจสอบคำสั่งซื้อหรือติดต่อฝ่ายสนับสนุน','ติดต่อฝ่ายสนับสนุน'],
 tr:['Ürünleri teslim aldığınızı doğrulayın','Her miktarı yalnızca gerçekten teslim aldıysanız doğrulayın. Eksik veya hasarlı ürünler için destekle iletişime geçin.','Bu miktarı teslim aldım','Teslim alma doğrulandı','Teslim alma doğrulanamadı. Siparişi inceleyin veya destekle iletişime geçin.','Destekle iletişime geçin'],
 ur:['سامان وصول ہونے کی تصدیق کریں','ہر مقدار کی تصدیق صرف تب کریں جب واقعی موصول ہوئی ہو۔ کچھ گم یا خراب ہو تو مدد سے رابطہ کریں۔','میں نے یہ مقدار وصول کی','وصولی کی تصدیق ہو گئی','وصولی کی تصدیق نہیں ہو سکی۔ آرڈر دیکھیں یا مدد سے رابطہ کریں۔','مدد سے رابطہ کریں'],
 vi:['Xác nhận đã nhận hàng','Chỉ xác nhận từng số lượng nếu thực sự đã nhận. Nếu thiếu hoặc hư hỏng, hãy liên hệ hỗ trợ.','Tôi đã nhận số lượng này','Đã xác nhận nhận hàng','Không thể xác nhận nhận hàng. Hãy kiểm tra đơn hoặc liên hệ hỗ trợ.','Liên hệ hỗ trợ'],
 zh:['确认收到商品','仅在实际收到时确认每项数量。如有缺失或损坏，请联系支持。','我已收到该数量','已确认收货','无法确认收货。请检查订单或联系支持。','联系支持']
};
export default function CourierMerchandiseReceipt({orderId,child,onChanged}){
 const {t,i18n}=useTranslation();
 const c=copy[(i18n.language||'en').split('-')[0]]||copy.en;
 const [data,setData]=useState(null),[checked,setChecked]=useState({}),[error,setError]=useState(false),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0);
 const generation=useRef(0),lock=useRef(false);
 const active=import.meta.env.VITE_MARKETPLACE_COURIER_RECEIPT_BRIDGE_ENABLED==='true';
 const url='/orders/'+encodeURIComponent(orderId)+'/suborders/'+encodeURIComponent(String(child.id))+'/courier-receipt';
 useEffect(()=>{
  const token=++generation.current;const ctl=new AbortController();setData(null);setChecked({});setError(false);
  if(active)api.get(url,{signal:ctl.signal}).then(r=>{if(generation.current===token)setData(r.data?.data||null);}).catch(()=>{if(generation.current===token&&!ctl.signal.aborted)setError(true);});
  return()=>{++generation.current;ctl.abort();};
 },[active,url,attempt]);
 const lines=data?.lines||[];
 const matching=lines.length>0&&lines.every(l=>child.items.some(i=>String(i.id)===l.itemId&&Number(i.quantity)===l.quantity));
 async function submit(){
  if(lock.current||!data?.eligible||!matching||!lines.every(l=>checked[l.itemId]))return;
  const token=generation.current;lock.current=true;setBusy(true);setError(false);
  try{const r=await api.post(url,{confirmed:true,manifestHash:data.manifestHash,lines});
   if(generation.current!==token)return;
   if(r.data?.data?.confirmed!==true)throw Error('Receipt not confirmed');
   setData({...data,confirmed:true});onChanged?.();
  }catch{if(generation.current===token)setError(true);}
  finally{lock.current=false;if(generation.current===token)setBusy(false);}
 }
 if(!active||data?.pending||(!data?.available&&!error))return null;
 const help=<Link to="/support" className="underline" data-track-private>{c[5]}</Link>;
 if(data?.confirmed)return <p role="status">{c[3]}</p>;
 return <section className="space-y-2 border border-border rounded p-3" data-track-private>
  {error&&<p role="alert">{c[4]} <button type="button" data-track-private onClick={()=>setAttempt(n=>n+1)}>{t('common.retry')}</button> {help}</p>}
  {data?.available&&data.eligible&&matching&&<><h4 className="font-semibold">{c[0]}</h4><p>{c[1]}</p>
   {lines.map(l=><label key={l.itemId} className="flex items-center gap-2"><input type="checkbox" data-track-private checked={!!checked[l.itemId]} onChange={e=>setChecked(p=>({...p,[l.itemId]:e.target.checked}))}/><span>{child.items.find(i=>String(i.id)===l.itemId)?.product_name} · {c[2]}: {l.quantity}</span></label>)}
   <button type="button" data-track-private disabled={busy||!lines.every(l=>checked[l.itemId])} onClick={submit}>{c[0]}</button> {help}</>}
  {data?.available&&(!data.eligible||!matching)&&<p>{c[4]} {help}</p>}
 </section>;
}
