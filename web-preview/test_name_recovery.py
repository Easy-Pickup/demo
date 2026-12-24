import unittest
from server import inferred_dispatch_name,driver_display_details
class TestNameRecovery(unittest.TestCase):
 def check(self,raw,expected,details=None):
  ride={'dispatch_original':raw,'details':details or {}}
  self.assertEqual(inferred_dispatch_name(ride),expected)
  self.assertEqual(driver_display_details(ride).get('rider_name',''),expected)
  self.assertEqual(ride['details'],details or {})
 def test_explicit(self):
  self.check('服務項目\n機場接送\n乘客姓名\n王*明\n聯絡電話\n0900000001','王*明')
  self.check('乘客姓名：王小明\n聯絡電話\n0900000001','王小明')
 def test_vip_label(self):
  self.check('送機\n貴賓姓名：王小明\n聯絡電話：0900000001','王小明')
 def test_adjacent_phone_and_title(self):
  self.check('測試科技\n王小明資深專員\n\n0900-000001\n下車地點\n測試路99號','王小明資深專員')
  self.check('林小花0912-000-001\n上車地點：測試路99號','林小花')
 def test_conflicts_and_saved_value(self):
  self.check('王小明0900000001\n張小花0900000002','張小花',{'recipient':'0900000002'})
  self.check('王小明0900000001\n張小花0900000002','')
  self.check('乘客姓名\n王小明\n乘客姓名\n張小花','')
  self.check('乘客姓名\n王小明','陳怡君',{'rider_name':'陳怡君'})
  self.check('測試科技\n0900000001','')
  self.check('乘客姓名\n聯絡電話\n0900000001','')
 def test_title_and_labeled_mobile(self):
  self.check('12/24 MU5001—16:30接機 MU5001\n測試科技\n\n陳小明處長 0900-000001\n下車地點\n測試路99號','陳小明處長')
  self.check('12/24(13:30)接機BR169\n測試科技\n 黃小凱\n行動電話\n0900000002\n下車地點\n測試路99號','黃小凱')
  self.check('黃小凱\n行動電話：0900000002','黃小凱')
  self.check('測試科技\n行動電話\n0900000002','')
  self.check('陳小明處長 0900000001','陳小明處長',{'rider_name':'陳小明處長'})
 def test_no_original(self):
  self.check('','')
if __name__=='__main__':unittest.main()
