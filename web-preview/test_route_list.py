import unittest
from server import driver_route_areas,list_county
class RouteList(unittest.TestCase):
    def test_departure_arrival_and_business(self):
        self.assertEqual(driver_route_areas(dict(kind='departure',details={'pickup':'竹北市測試酒店','dropoff':'桃園機場 第二航廈'})),{'route_from':'新竹縣','route_to':'桃機'})
        self.assertEqual(driver_route_areas(dict(kind='arrival',details={'pickup':'桃園機場','dropoff':'苗栗縣頭份市測試路123號'})),{'route_from':'桃機','route_to':'苗栗縣'})
        self.assertEqual(driver_route_areas(dict(kind='arrival',details={'dropoff':'新竹縣竹北市測試路99號'},dispatch_original='12/24 松山機場 B7501—13:10)接機')),{'route_from':'松山','route_to':'新竹縣'})
        self.assertEqual(driver_route_areas(dict(kind='business',details={'pickup':'新竹市測試路','dropoff':'桃園市觀音區測試路'})),{'route_from':'新竹市','route_to':'桃園市'})
    def test_privacy_and_no_guess(self):
        self.assertEqual(list_county('竹南鎮測試路99號'),'苗栗縣')
        self.assertEqual(list_county('新竹市中山路99號'),'新竹市')
        self.assertEqual(list_county('中山路99號'),'')
        self.assertEqual(driver_route_areas(dict(kind='arrival',details={'dropoff':'測試路99號'})),{'route_from':'機場','route_to':''})
if __name__=='__main__':unittest.main()
