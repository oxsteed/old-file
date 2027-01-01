// Same explicit policy across all supported languages; no guaranteed
// restaurant completion when its current order requires reconciliation.
export const restaurantCourierMessages = {
 en:'The merchant pays the courier fee separately. Verified PIN delivery completes the restaurant order only if it is still ready, paid and unchanged; otherwise operations must reconcile it. Confirm the actual package and delivery windows.',
 fr:'Le commerçant paie séparément le transport. La livraison vérifiée par code PIN ne clôture la commande que si elle reste prête, payée et inchangée ; sinon, les opérations doivent la rapprocher. Confirmez le colis réel et les créneaux de livraison.',
 ht:'Machann nan peye frè livrezon an apa. Livrezon ak kòd PIN verifye konplete kòmand restoran an sèlman si li toujou pare, peye epi li pa chanje; sinon ekip operasyon an dwe regle diferans lan. Konfime pake a ak lè livrezon yo.',
 es:'El comerciante paga el envío por separado. La entrega verificada con PIN completa el pedido solo si sigue listo, pagado y sin cambios; en caso contrario, operaciones debe conciliarlo. Confirme el paquete real y las franjas de entrega.',
 ar:'يدفع التاجر أجرة التوصيل بشكل منفصل. لا يُستكمل طلب المطعم بالتسليم الموثق برمز PIN إلا إذا ظل جاهزًا ومدفوعًا ولم يتغير؛ وإلا يلزم تسويته تشغيليًا. أكد الطرد الفعلي وفترات التسليم.',
 bn:'ব্যবসায়ী কুরিয়ার ফি আলাদাভাবে দেন। PIN-যাচাইকৃত ডেলিভারিতে রেস্তোরাঁর অর্ডার তখনই সম্পন্ন হয় যখন সেটি প্রস্তুত, পরিশোধিত ও অপরিবর্তিত থাকে; নইলে পরিচালনা দলকে সমন্বয় করতে হবে। প্রকৃত প্যাকেজ ও ডেলিভারির সময়সীমা নিশ্চিত করুন।',
 de:'Der Händler zahlt die Kuriergebühr separat. Eine per PIN bestätigte Lieferung schließt die Restaurantbestellung nur ab, wenn sie weiterhin bereit, bezahlt und unverändert ist; sonst ist eine operative Klärung erforderlich. Bestätigen Sie das tatsächliche Paket und die Lieferzeitfenster.',
 hi:'व्यापारी कुरियर शुल्क अलग से देता है। PIN से सत्यापित डिलीवरी रेस्तरां ऑर्डर को तभी पूरा करती है जब वह तैयार, भुगतान किया हुआ और अपरिवर्तित हो; अन्यथा संचालन टीम को उसका मिलान करना होगा। वास्तविक पैकेज और डिलीवरी समय की पुष्टि करें।',
 id:'Merchant membayar ongkos kurir secara terpisah. Pengiriman terverifikasi PIN hanya menyelesaikan pesanan restoran jika masih siap, lunas, dan tidak berubah; jika tidak, tim operasional harus merekonsiliasinya. Konfirmasi paket sebenarnya dan jendela pengiriman.',
 it:'Il commerciante paga separatamente il corriere. La consegna verificata con PIN completa l’ordine del ristorante solo se è ancora pronto, pagato e invariato; altrimenti occorre una riconciliazione operativa. Conferma il pacco effettivo e le fasce di consegna.',
 ja:'加盟店が配送料を別途支払います。PINで確認された配達は、レストランの注文が準備済み・支払済みで変更されていない場合にのみ完了となります。それ以外は運用担当者による照合が必要です。実際の荷物と配達時間帯を確認してください。',
 ko:'판매자가 배송비를 별도로 지불합니다. PIN으로 확인된 배송은 음식점 주문이 준비되고 결제되었으며 변경되지 않은 경우에만 완료됩니다. 그 외에는 운영팀의 확인 및 조정이 필요합니다. 실제 포장물과 배송 시간대를 확인하세요.',
 pt:'O comerciante paga a taxa de estafeta separadamente. A entrega verificada por PIN só conclui a encomenda do restaurante se continuar pronta, paga e inalterada; caso contrário, a equipa de operações deve reconciliá-la. Confirme o volume real e os intervalos de entrega.',
 ru:'Продавец оплачивает курьера отдельно. Доставка с подтверждённым PIN завершает заказ ресторана только если он по-прежнему готов, оплачен и не изменён; иначе требуется сверка операционной службой. Подтвердите фактическую упаковку и интервалы доставки.',
 sw:'Mfanyabiashara hulipa ada ya msafirishaji kando. Uwasilishaji uliothibitishwa kwa PIN hukamilisha oda ya mgahawa tu ikiwa bado iko tayari, imelipwa na haijabadilika; vinginevyo timu ya operesheni lazima ifanye upatanisho. Thibitisha kifurushi halisi na vipindi vya uwasilishaji.',
 th:'ร้านค้าชำระค่าจัดส่งแยกต่างหาก การส่งที่ยืนยันด้วย PIN จะทำให้คำสั่งซื้อร้านอาหารเสร็จสมบูรณ์เฉพาะเมื่อยังพร้อม ชำระเงินแล้ว และไม่เปลี่ยนแปลง มิฉะนั้นทีมปฏิบัติการต้องตรวจสอบกระทบยอด ยืนยันพัสดุจริงและช่วงเวลาจัดส่ง',
 tr:'Satıcı kurye ücretini ayrı öder. PIN ile doğrulanan teslimat, restoran siparişini yalnızca hâlâ hazır, ödenmiş ve değişmemişse tamamlar; aksi halde operasyon ekibinin uzlaştırması gerekir. Gerçek paketi ve teslimat zaman aralıklarını onaylayın.',
 ur:'تاجر کورئیر کی فیس الگ ادا کرتا ہے۔ PIN سے تصدیق شدہ ترسیل ریستوران کا آرڈر صرف تب مکمل کرتی ہے جب وہ تیار، ادا شدہ اور تبدیل نہ ہوا ہو؛ بصورت دیگر آپریشنز ٹیم کو مصالحت کرنا ہوگی۔ اصل پیکج اور ترسیل کے اوقات کی تصدیق کریں۔',
 vi:'Người bán thanh toán phí giao hàng riêng. Giao hàng xác minh bằng PIN chỉ hoàn tất đơn nhà hàng nếu đơn vẫn sẵn sàng, đã thanh toán và không thay đổi; nếu không, bộ phận vận hành phải đối soát. Xác nhận kiện hàng thực tế và khung giờ giao.',
 zh:'商家单独支付快递费用。只有在餐厅订单仍已备妥、已付款且未更改时，经PIN验证的配送才会完成订单；否则运营团队必须进行核对。请确认实际包裹和配送时间段。',
};
export function restaurantCourierMessage(locale) {
 return restaurantCourierMessages[String(locale||'en').split('-')[0]] || restaurantCourierMessages.en;
}
