alter table public.sn_driver_dispatch add column issue jsonb;
alter table public.sn_driver_dispatch add column resolution jsonb;

-- Coordinates are the pickup site. A country uses its map outline, including holes.
-- All statistics stay within the same account/participant boundary as the order views.
create function public.sn_area_task_stats(scope jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 viewer uuid:=auth.uid();
 admin boolean;
 area text:=scope->>'level';
 south float8;
 west float8;
 north float8;
 east float8;
 result jsonb;
begin
 if viewer is null then raise insufficient_privilege; end if;
 if area is null or area not in ('global','international','national','city') or pg_column_size(scope)>100000
   then raise invalid_parameter_value; end if;
 admin:=public.sn_map_admin(viewer);
 if area<>'global' then
   south:=(scope#>>'{bounds,0}')::float8; west:=(scope#>>'{bounds,1}')::float8;
   north:=(scope#>>'{bounds,2}')::float8; east:=(scope#>>'{bounds,3}')::float8;
   if not coalesce(south between -90 and 90 and north between south and 90 and west between -180 and 180
       and east between -180 and 180,false) then raise invalid_parameter_value; end if;
 end if;
 if area='national' and coalesce(jsonb_array_length(scope->'polygons'),0)=0 then raise invalid_parameter_value; end if;

 with outlines as materialized (
   select p.position as polygon_id,r.position as ring_id,
     ('('||string_agg('('||(q.vertex->>0)::float8||','||(q.vertex->>1)::float8||')',',' order by q.position)||')')::polygon as shape
   from jsonb_array_elements(case when area in ('national','city') then coalesce(scope->'polygons','[]') else '[]'::jsonb end) with ordinality as p(rings,position)
   cross join lateral jsonb_array_elements(p.rings) with ordinality as r(vertices,position)
   cross join lateral jsonb_array_elements(r.vertices) with ordinality as q(vertex,position)
   group by p.position,r.position
 ), source as (
   select d.created,(d.payload#>>'{vendor,lat}')::float8 as lat,(d.payload#>>'{vendor,lng}')::float8 as lng,
     d.state in ('done','collected_order') as done,
     d.state in ('waiting','offered','accepted','paid','pickup') as pending,
     d.state='cancelled' as cancelled,
     d.state in ('pickup','payment_failed') or (d.issue is not null and d.state in ('waiting','offered','accepted','paid')) as issue,
     (d.state='paid' and coalesce(d.picked_up_at,d.created)<now()-interval '45 minutes' or
      d.state in ('waiting','offered','accepted') and d.created<now()-interval '10 minutes') as delayed,
     0::numeric as turnover,t.charged_cents as test_cents
   from public.sn_driver_dispatch d
   left join public.vendors v on v.id=d.payload#>>'{vendor,id}'
   left join public.sn_test_orders t on t.user_id=d.buyer and t.id=d.id and d.state in ('done','collected_order')
   where (d.created>=now()-interval '30 days' or d.state in ('waiting','offered','accepted','paid','pickup'))
     and (admin or viewer in (d.buyer,d.driver,v.owner_id))
   union all
   select o.created_at,coalesce(o.vendor_lat,v.lat),coalesce(o.vendor_lng,v.lng),
     o.status in ('delivered','completed') or h.state='delivered',
     o.status not in ('delivered','completed','cancelled','canceled','failed','rejected','refunded','declined','spoiled')
       and coalesce(h.state not in ('delivered','refund','driver_damage'),true),
     o.status in ('cancelled','canceled','rejected','refunded','declined','spoiled') or h.state in ('refund','driver_damage'),
     o.status in ('failed','spoiled') or h.state in ('review','disputed'),
     o.delivery_deadline<now() and o.status not in ('delivered','completed','cancelled','canceled','failed','rejected','refunded','declined','spoiled')
       and coalesce(h.state not in ('delivered','refund','driver_damage'),true),
     case when h.state='delivered' then h.total else 0 end,0
   from public.orders o
   left join public.vendors v on v.id=o.vendor_id
   left join public.sn_order_holds h on h.id=o.id
   where (o.created_at>=now()-interval '30 days' or o.status not in ('delivered','completed','cancelled','canceled','failed','rejected','refunded','declined','spoiled'))
     and (admin or viewer in (o.customer_id,o.driver_id,v.owner_id,h.vendor))
 ), scoped as (
   select * from source s
   where area='global' or (s.lat between south and north and
     (west<=east and s.lng between west and east or west>east and (s.lng>=west or s.lng<=east)) and
     (not(scope ? 'polygons') or exists(select 1 from outlines a where point(s.lng,s.lat) <@ a.shape
       group by polygon_id having bool_or(ring_id=1) and not bool_or(ring_id>1))))
 )
 select jsonb_build_object('ok',true,'network',admin,'tasks',count(*) filter(where created>=now()-interval '30 days'),
   'completed',count(*) filter(where done and created>=now()-interval '30 days'),'pending',count(*) filter(where pending),
   'problems',count(*) filter(where issue),'delayed',count(*) filter(where delayed),
   'turnover',coalesce(sum(turnover) filter(where created>=now()-interval '30 days'),0),
   'test_cents',coalesce(sum(test_cents) filter(where created>=now()-interval '30 days'),0))
 into result from scoped
 where created>=now()-interval '30 days' or (pending and not done and not cancelled);
 return result;
end $$;

revoke all on function public.sn_area_task_stats(jsonb) from public,anon,authenticated;

alter function public.sn_dispatch(text,jsonb) rename to sn_dispatch_before_task_manager;
revoke all on function public.sn_dispatch_before_task_manager(text,jsonb) from public,anon,authenticated;
create function public.sn_dispatch(action text,details jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 viewer uuid:=auth.uid();
 job public.sn_driver_dispatch%rowtype;
 admin boolean;
 participant boolean;
 result jsonb;
 outcome jsonb;
 reason text:=nullif(btrim(details->>'reason'),'');
 refund integer:=0;
 rows jsonb;
begin
 if viewer is null then raise insufficient_privilege; end if;
 if action='area_stats' then return public.sn_area_task_stats(details); end if;
 admin:=public.sn_map_admin(viewer);
 if action in ('complete','report_issue','cancel_test') then
   perform pg_advisory_xact_lock(86114465);
   select * into job from public.sn_driver_dispatch d where d.id=(details->>'id')::uuid;
   if not found then return jsonb_build_object('error','assignment_changed'); end if;
   if action='complete' and job.driver=viewer and job.state='paid' and job.picked_up_at is null then
     return jsonb_build_object('error','picked_up_required');
   end if;
   if action in ('report_issue','cancel_test') then
     participant:=coalesce(viewer in (job.buyer,job.driver),false) or exists (
       select 1 from public.vendors v where v.id=job.payload#>>'{vendor,id}' and v.owner_id=viewer
     );
     if action='cancel_test' and job.state='cancelled' and (job.buyer=viewer or admin) then
       outcome:=job.resolution;
     else
       if job.state not in ('waiting','offered','accepted','paid','pickup','payment_failed') then
         return jsonb_build_object('error','assignment_changed');
       end if;
       if details->>'reason' is null or reason is null or length(reason)>400 then raise invalid_parameter_value; end if;
       if action='report_issue' then
         if not (admin or participant) then raise insufficient_privilege; end if;
         update public.sn_driver_dispatch set issue=coalesce(issue,jsonb_build_object('reason',reason,'at',now(),'by',viewer)) where id=job.id;
       else
         if not (admin and (job.picked_up_at is null or job.issue is not null) or job.buyer=viewer and job.picked_up_at is null)
           then raise insufficient_privilege; end if;
         if job.state='paid' then
           select t.charged_cents into refund from public.sn_test_orders t where t.user_id=job.buyer and t.id=job.id;
           if refund is null then return jsonb_build_object('error','test_receipt_missing'); end if;
           update public.sn_test_wallets set balance_cents=balance_cents+refund where user_id=job.buyer;
           if not found then return jsonb_build_object('error','test_receipt_missing'); end if;
         end if;
         outcome:=jsonb_build_object('reason',reason,'at',now(),'refund_cents',refund,'by',viewer);
         update public.sn_driver_dispatch set state='cancelled',resolution=outcome,completed=now(),deadline=null where id=job.id;
       end if;
     end if;
     action:='poll';
   end if;
 end if;

 result:=public.sn_dispatch_before_task_manager(action,details);
 if result ? 'error' then return result; end if;
 select coalesce(jsonb_agg(o.row || jsonb_build_object(
   'issue',d.issue-'by','resolution',d.resolution-'by',
   'can_report',(d.state in ('waiting','offered','accepted','paid','pickup','payment_failed') and
     (admin or coalesce(viewer in(d.buyer,d.driver,(o.row->>'vendor_account')::uuid),false))),
   'can_cancel',(d.state in ('waiting','offered','accepted','paid','pickup','payment_failed') and
     (admin and (d.picked_up_at is null or d.issue is not null) or d.buyer=viewer and d.picked_up_at is null))
 ) order by o.position),'[]') into rows
 from jsonb_array_elements(result->'tracking') with ordinality as o(row,position)
 join public.sn_driver_dispatch d on d.id=(o.row->>'id')::uuid;
 result:=jsonb_set(result,'{tracking}',rows);
 if (result#>>'{assignment,id}') is not null then
   select * into job from public.sn_driver_dispatch d where d.id=(result#>>'{assignment,id}')::uuid;
   if job.state in ('accepted','paid') then
     result:=jsonb_set(result,'{assignment}',(result->'assignment') || jsonb_build_object(
       'mine',job.buyer=viewer,'issue',job.issue-'by','can_report',true,
       'can_cancel',admin and (job.picked_up_at is null or job.issue is not null) or job.buyer=viewer and job.picked_up_at is null));
   end if;
 end if;
 if outcome is not null then result:=result || jsonb_build_object('resolution',outcome-'by'); end if;
 return result;
end $$;

revoke all on function public.sn_dispatch(text,jsonb) from public,anon;
grant execute on function public.sn_dispatch(text,jsonb) to authenticated;
