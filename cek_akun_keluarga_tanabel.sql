-- Baca saja: akun anggota household "keluarga Tanabel".
select
  u.email as surel,
  m.role as peran,
  m.display_name as nama_panggilan,
  m.joined_at as bergabung_pada
from public.households h
join public.household_members m
  on m.household_id = h.id
join auth.users u
  on u.id = m.user_id
where h.name = 'keluarga Tanabel'
order by m.joined_at, u.email;
