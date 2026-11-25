import { useEffect, useState } from 'react';
import api from '../../services/api';
import { useBranch } from '../../context/BranchContext';
import PageHeader from '../../components/common/PageHeader';
import Skeleton from '../../components/common/Skeleton';
import Pagination from '../../components/common/Pagination';
import FilterBar, { FilterField } from '../../components/filters/FilterBar';
import Badge, { statusBadge } from '../../components/common/Badge';
import AuthImage from '../../components/common/AuthImage';
import Modal from '../../components/common/Modal';
import AttendanceLocation from '../../components/attendance/AttendanceLocation';
import OwnerAttendanceTable from '../../components/attendance/OwnerAttendanceTable';

export default function TrainerAttendance() {
  const { selectedBranch } = useBranch();
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [trainers, setTrainers] = useState([]);
  const [page, setPage] = useState(1);
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [filters, setFilters] = useState({
    trainerId: '',
    date: new Date().toISOString().slice(0, 10),
    status: '',
  });

  useEffect(() => {
    api.get('/trainers', { params: { limit: 100 } }).then(({ data }) => setTrainers(data.items || []));
  }, [selectedBranch]);

  useEffect(() => {
    const load = async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await api.get('/trainer-attendance', {
          params: { ...filters, includeAbsent: true, page },
        });
        setRows(data.items || []);
        setPagination(data.pagination);
      } finally {
        if (!silent) setLoading(false);
      }
    };
    load();
    const timer = setInterval(() => load(true), 12000);
    return () => clearInterval(timer);
  }, [selectedBranch, filters, page]);

  const liveRows = rows.filter((r) => r.checkInTime && !r.checkOutTime);

  return (
    <div>
      <PageHeader
        title="Trainer Attendance"
        subtitle="All-branch mode lists every trainer for the selected day"
      />
      <FilterBar>
        <FilterField label="Trainer">
          <select
            value={filters.trainerId}
            onChange={(e) => setFilters({ ...filters, trainerId: e.target.value })}
          >
            <option value="">All</option>
            {trainers.map((t) => (
              <option key={t._id} value={t._id}>
                {t.name}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Date">
          <input
            type="date"
            value={filters.date}
            onChange={(e) => setFilters({ ...filters, date: e.target.value })}
          />
        </FilterField>
        <FilterField label="Status">
          <select
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          >
            <option value="">All</option>
            <option value="present">Present</option>
            <option value="late">Late</option>
            <option value="absent">Absent</option>
            <option value="in_progress">On shift</option>
            <option value="holiday">Holiday</option>
          </select>
        </FilterField>
      </FilterBar>

      {!loading && liveRows.length ? (
        <div className="mb-6 grid gap-4 lg:grid-cols-2">
          {liveRows.map((row) => (
            <div
              key={row._id}
              className="rounded-2xl border border-sky-500/25 bg-sky-500/[0.06] p-4 shadow-sm ring-1 ring-sky-500/10"
            >
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <p className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
                    {row.trainerId?.name || 'Trainer'}
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-[var(--text-muted)]">
                    {row.branchId?.name || '—'}
                  </p>
                </div>
                {row.outsideGym ? (
                  <Badge tone="amber">Left check-in area</Badge>
                ) : (
                  statusBadge(row.status)
                )}
              </div>
              <AttendanceLocation
                location={row.lastKnownLocation || row.checkInLocation}
                showMap
                updatedAt={row.lastLocationAt}
              />
            </div>
          ))}
        </div>
      ) : null}

      {loading ? (
        <Skeleton />
      ) : (
        <>
          <OwnerAttendanceTable rows={rows} onPhoto={setSelectedPhoto} />
          <Modal
            open={!!selectedPhoto}
            title={selectedPhoto?.alt || 'Attendance photo'}
            onClose={() => setSelectedPhoto(null)}
            wide
          >
            {selectedPhoto ? (
              <div className="flex items-center justify-center">
                <AuthImage
                  src={selectedPhoto.src}
                  alt={selectedPhoto.alt}
                  className="max-h-[70vh] max-w-full rounded-xl object-contain"
                />
              </div>
            ) : null}
          </Modal>
          <Pagination pagination={pagination} onPage={setPage} />
        </>
      )}
    </div>
  );
}
