# Construit un petit GTFS de test (tests/fixture.zip)
import zipfile, sys
files = {
 'stops.txt': '﻿stop_id,stop_name,location_type,parent_station\n"SP:1",P+R Simone Veil,1,\n"Q:1",P+R Simone Veil,0,"SP:1"\nSP:2,Gare La Rochelle - Jean Moulin,1,\nQ:2,Gare La Rochelle - Jean Moulin,0,SP:2\nQ:3,"Autre, arrêt",0,\n',
 'routes.txt': 'route_id,route_short_name,route_long_name\nR5,5,"Chef de Baie <> Aytré"\nR19,19,Ligne 19\nR3,3,Ligne 3\n',
 'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id\nR5,WK,T1,Port-Neuf,1\nR19,WK,T2,Dames Blanches,1\nR5,SA,T3,Port-Neuf,1\nR3,WK,T4,Autre,1\nR5,WK,T5,Sens inverse,0\n',
 'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\r\n"T1",07:40:00,07:40:00,"Q:1",1\r\nT1,07:43:18,07:43:18,Q:2,2\r\nT2,07:52:00,07:52:00,Q:1,5\r\nT2,07:56:38,07:56:38,Q:2,9\r\nT3,08:12:00,08:12:00,Q:1,1\r\nT3,08:14:38,08:14:38,Q:2,2\r\nT4,07:00:00,07:00:00,Q:1,1\r\nT4,07:05:00,07:05:00,Q:2,2\r\nT5,09:00:00,09:00:00,Q:2,1\r\nT5,09:03:00,09:03:00,Q:1,2\r\n',
 'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,0,0,20261123,20270702\nSA,0,0,0,0,0,1,0,20261128,20270626\n',
 'calendar_dates.txt': 'service_id,date,exception_type\nWK,20261225,2\nSA,20261224,1\n',
}
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
    for n, c in files.items(): z.writestr('gtfs/' + n, c.encode('utf-8'))
