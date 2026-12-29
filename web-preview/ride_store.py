"""Driver order records and vehicle profile. Do not store GPS, passenger messages, or driver sessions."""
import json
import secrets
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path


class RideStore:
    def __init__(self, *, path=None, dsn=None):
        if bool(path) == bool(dsn):
            raise ValueError('Configure exactly one ride store')
        if path:
            path=Path(path).expanduser().resolve()
            if not path.exists():
                try:
                    with path.open('xb'):
                        pass
                    path.chmod(0o600)
                except FileExistsError:
                    pass
            self.connect=lambda:sqlite3.connect(path, timeout=8)
            self.mark='?'
        else:
            import psycopg
            self.connect=lambda:psycopg.connect(dsn, connect_timeout=8)
            self.mark='%s'
        with self.db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS ep_trip_record (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS ep_driver_contact (id TEXT PRIMARY KEY, plate_key TEXT NOT NULL UNIQUE, revision BIGINT NOT NULL, body TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS ep_trip_history (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS ep_trip_completion (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS ep_trip_contact_fallback (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS ep_driver_profile (id TEXT PRIMARY KEY, revision BIGINT NOT NULL, body TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS ep_trip_setting (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS ep_route_usage (bucket TEXT PRIMARY KEY, calls INTEGER NOT NULL)')
            db.execute(f"INSERT INTO ep_trip_setting VALUES ('invite', {self.mark}) ON CONFLICT (id) DO NOTHING",
                       (secrets.token_hex(32),))
            self.invite_key=bytes.fromhex(db.execute("SELECT body FROM ep_trip_setting WHERE id = 'invite'").fetchone()[0])

    @contextmanager
    def db(self):
        with closing(self.connect()) as connection:
            with connection:
                yield connection

    def load(self):
        with self.db() as db:
            return [(i,json.loads(body)) for i,body in db.execute('SELECT id, body FROM ep_trip_record ORDER BY id')]

    def record_body(self, ride):
        record={key:ride[key] for key in ('day','flight','kind','vehicle','invite_version','dispatch_time')}
        record['opened_at']=ride.get('opened_at','')
        if ride.get('work_start_at'):record['work_start_at']=ride['work_start_at']
        if ride.get('line'):record['line']=ride['line']
        if ride.get('vehicle_photo_opt_out'):
            record['vehicle_photo_opt_out']=True
        if ride.get('vehicle_photo'):
            record['vehicle_photo']=ride['vehicle_photo']
        record['details']=ride.get('details',{})
        if ride.get('dispatch_original'):record['dispatch_original']=ride['dispatch_original']
        if ride.get('ufirst_source'):record['ufirst_source']=ride['ufirst_source']
        record['flight_day']=ride.get('flight_day','')
        record['expires']=ride['expires'].isoformat()
        record['viewer']=ride['viewer'].hex() if ride['viewer'] else ''
        if ride.get('batch_signature'):record['batch_signature']=ride['batch_signature']
        return json.dumps(record, ensure_ascii=False)

    def create_batch(self, rides):
        m=self.mark
        with self.db() as db:
            for ident,ride in rides:
                db.execute(f'INSERT INTO ep_trip_record VALUES ({m}, {m})',(ident,self.record_body(ride)))

    def save(self, ident, ride, *, create=False, fallback=None):
        body=self.record_body(ride)
        m=self.mark
        with self.db() as db:
            if create:
                db.execute(f'INSERT INTO ep_trip_record VALUES ({m}, {m})', (ident,body))
            else:
                updated=db.execute(f'UPDATE ep_trip_record SET body = {m} WHERE id = {m}', (body,ident))
                if updated.rowcount!=1:
                    raise RuntimeError('Ride is no longer stored')
            if fallback is not None:self._save_contact_fallback(db,fallback)

    def load_profile(self, slot="driver"):
        with self.db() as db:
            row=db.execute(f"SELECT revision, body FROM ep_driver_profile WHERE id = {self.mark}",(slot,)).fetchone()
            return (row[0],json.loads(row[1])) if row else (0,None)

    def save_profile(self, revision, profile, slot="driver"):
        body=json.dumps(profile,ensure_ascii=False)
        m=self.mark
        with self.db() as db:
            if revision==0:
                result=db.execute(f"INSERT INTO ep_driver_profile VALUES ({m}, 1, {m}) ON CONFLICT (id) DO NOTHING",(slot,body))
            else:
                result=db.execute(f"UPDATE ep_driver_profile SET revision = revision + 1, body = {m} WHERE id = {m} AND revision = {m}",(body,slot,revision))
            return result.rowcount==1

    def load_flight_settings(self):
        with self.db() as db:
            return {key:json.loads(body) for key,body in db.execute("SELECT id, body FROM ep_trip_setting WHERE id LIKE 'flight:%'")}

    def save_flight_setting(self,key,value):
        m=self.mark
        with self.db() as db:
            db.execute(f"INSERT INTO ep_trip_setting VALUES ({m},{m}) ON CONFLICT (id) DO UPDATE SET body = excluded.body",
                       (key,json.dumps(value,ensure_ascii=False)))

    def reserve_google_route(self, now, daily_limit=100, monthly_limit=3100):
        return self._reserve_google_usage(now, daily_limit, monthly_limit, '')

    def reserve_google_map(self, now, daily_limit=150, monthly_limit=4500):
        # Separate counters; nothing about the ride or location is stored.
        return self._reserve_google_usage(now, daily_limit, monthly_limit, 'map:')

    def _reserve_google_usage(self, now, daily_limit, monthly_limit, prefix):
        # Atomic across concurrent requests and independent processes (including restart).
        # Monthly row first gives a consistent lock order; both counters roll back on failure.
        class LimitReached(Exception):pass
        m=self.mark
        buckets=((prefix+'month:'+now.strftime('%Y-%m'),monthly_limit),(prefix+'day:'+now.date().isoformat(),daily_limit))
        try:
            with self.db() as db:
                for bucket,limit in buckets:
                    sql=f"INSERT INTO ep_route_usage (bucket,calls) VALUES ({m},1) ON CONFLICT (bucket) DO UPDATE SET calls=ep_route_usage.calls+1 WHERE ep_route_usage.calls < {m}"
                    if db.execute(sql,(bucket,limit)).rowcount!=1:raise LimitReached()
            return True
        except LimitReached:return False

    def load_completed(self):
        with self.db() as db:
            return [(i,json.loads(body)) for i,body in db.execute('SELECT id, body FROM ep_trip_completion')]

    def delete_completed(self, ident):
        with self.db() as db:
            db.execute(f'DELETE FROM ep_trip_completion WHERE id = {self.mark}',(ident,))

    def complete(self, ident, invite_hash, until, viewer, line, history=None, fallback=None):
        # Replace, not archive: only a short-lived, browser-bound receipt remains.
        body=json.dumps(dict(invite_hash=invite_hash.hex(),
                             until=until.isoformat(),viewer=viewer.hex(),line=line))
        with self.db() as db:
            removed=db.execute(f'DELETE FROM ep_trip_record WHERE id = {self.mark}',(ident,))
            if removed.rowcount!=1:
                raise RuntimeError('Ride is no longer stored')
            db.execute(f'INSERT INTO ep_trip_completion VALUES ({self.mark}, {self.mark})',(ident,body))
            if history is not None:self._insert_history(db,history)
            if fallback is not None:self._save_contact_fallback(db,fallback)

    def delete(self, ident, history=None, fallback=None):
        with self.db() as db:
            removed=db.execute(f'DELETE FROM ep_trip_record WHERE id = {self.mark}', (ident,))
            if history is not None:
                if removed.rowcount!=1:raise RuntimeError('Ride is no longer stored')
                self._insert_history(db,history)
            if fallback is not None:self._save_contact_fallback(db,fallback)

    def _save_contact_fallback(self,db,fallback):
        m=self.mark
        db.execute(f'INSERT INTO ep_trip_contact_fallback VALUES ({m},{m}) ON CONFLICT (id) DO UPDATE SET body = excluded.body',
                   (fallback['invite_hash'],json.dumps(fallback,ensure_ascii=False)))

    def save_contact_fallback(self,fallback):
        with self.db() as db:self._save_contact_fallback(db,fallback)

    def load_contact_fallbacks(self):
        with self.db() as db:
            return [json.loads(body) for (body,) in db.execute('SELECT body FROM ep_trip_contact_fallback')]

    def delete_contact_fallback(self,hashed):
        with self.db() as db:
            db.execute(f'DELETE FROM ep_trip_contact_fallback WHERE id = {self.mark}',(hashed,))

    def _insert_history(self,db,record):
        return db.execute(f'INSERT INTO ep_trip_history VALUES ({self.mark},{self.mark}) ON CONFLICT (id) DO NOTHING',
                          (record['id'],json.dumps(record,ensure_ascii=False))).rowcount

    def load_history(self):
        with self.db() as db:
            return [json.loads(body) for (body,) in db.execute('SELECT body FROM ep_trip_history')]

    def insert_history(self,records):
        with self.db() as db:
            return sum(self._insert_history(db,r) for r in records)

    def change_history(self,ident,old,new):
        with self.db() as db:
            row=db.execute(f'SELECT body FROM ep_trip_history WHERE id={self.mark}',(ident,)).fetchone()
            if not row or json.loads(row[0])!=old:return False
            if new is None:
                result=db.execute(f'DELETE FROM ep_trip_history WHERE id={self.mark} AND body={self.mark}',(ident,row[0]))
            else:
                result=db.execute(f'UPDATE ep_trip_history SET body={self.mark} WHERE id={self.mark} AND body={self.mark}',
                                  (json.dumps(new,ensure_ascii=False),ident,row[0]))
            return result.rowcount==1

    def load_contacts(self):
        with self.db() as db:
            return [dict(json.loads(body),id=ident,revision=rev) for ident,rev,body in
                    db.execute('SELECT id,revision,body FROM ep_driver_contact ORDER BY plate_key')]

    def create_contact(self,ident,body):
        m=self.mark
        with self.db() as db:
            result=db.execute(f'INSERT INTO ep_driver_contact VALUES ({m},{m},1,{m}) ON CONFLICT DO NOTHING',
                              (ident,body['plate_key'],json.dumps(body,ensure_ascii=False)))
            return result.rowcount==1

    def change_contact(self,ident,revision,body):
        m=self.mark
        with self.db() as db:
            if body is None:
                result=db.execute(f'DELETE FROM ep_driver_contact WHERE id={m} AND revision={m}',(ident,revision))
            else:
                result=db.execute(f'UPDATE ep_driver_contact SET plate_key={m},revision=revision+1,body={m} WHERE id={m} AND revision={m} AND NOT EXISTS (SELECT 1 FROM ep_driver_contact WHERE plate_key={m} AND id<>{m})',
                                  (body['plate_key'],json.dumps(body,ensure_ascii=False),ident,revision,body['plate_key'],ident))
            return result.rowcount==1
