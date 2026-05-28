export interface Paginated<T> {
  values: T[];
  next?: string;
  previous?: string;
  page?: number;
  pagelen?: number;
  size?: number;
}

export interface Workspace {
  uuid: string;
  slug: string;
  name: string;
  links?: { avatar?: { href: string } };
}

export interface Repository {
  uuid: string;
  slug: string;
  full_name: string;
  name: string;
  description?: string;
  is_private: boolean;
  mainbranch?: { name: string; type: string };
  workspace: { slug: string; name: string; uuid: string };
  links?: { avatar?: { href: string } };
}

export interface Branch {
  name: string;
  target: { hash: string; date?: string; message?: string };
  type: string;
}

export interface SrcEntry {
  type: 'commit_file' | 'commit_directory';
  path: string;
  size?: number;
  mimetype?: string | null;
  commit?: { hash: string };
}

export interface PermissionEntry {
  type: string;
  permission: 'admin' | 'write' | 'read';
  user?: { uuid: string; nickname?: string };
  repository: { full_name: string; uuid: string };
}

export interface PullRequest {
  id: number;
  title: string;
  state: string;
  links: { html: { href: string } };
}

export interface ApiError {
  type: 'error';
  error: { message: string; detail?: string };
}
