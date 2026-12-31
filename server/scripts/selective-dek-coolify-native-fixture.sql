CREATE TABLE applications(id bigserial primary key, uuid text not null unique, build_pack text not null, docker_compose text, created_at timestamp default now(),updated_at timestamp default now(),deleted_at timestamp);
CREATE TABLE servers(id bigserial primary key,deleted_at timestamp);
CREATE TABLE standalone_dockers(id bigserial primary key,deleted_at timestamp);
CREATE TABLE additional_destinations(application_id bigint,server_id bigint,standalone_docker_id bigint,status text);
CREATE TABLE environment_variables(
 id bigserial primary key, uuid text not null unique, key text not null,value text,comment text,
 resourceable_type text not null,resourceable_id bigint not null,is_preview boolean not null default false,
 is_runtime boolean default true,is_buildtime boolean default true,is_literal boolean default false,
 is_multiline boolean default false,is_shared boolean default false,is_required boolean default false,
 is_shown_once boolean default false,preserve_compose_null boolean default false,uses_legacy_escaping boolean default false,
 version text, "order" integer,created_at timestamp default now(),updated_at timestamp default now(),deleted_at timestamp);
INSERT INTO applications(id,uuid,build_pack,docker_compose) VALUES(15,'synthetic-app-15','dockercompose','synthetic cached compose');
